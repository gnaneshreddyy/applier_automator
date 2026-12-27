import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fitTo, schemaForModel } from "@applier/shared";
import { z } from "zod";
import { workspace, type Config } from "./config.ts";

/** The plan's usage limit was reached. Nothing is wrong with the job; it should wait. */
export class ClaudeLimitError extends Error {}
/** Claude Code is missing or signed out, which only the person can fix. */
export class ClaudeUnavailableError extends Error {}
export class ClaudeFailedError extends Error {}
export class ClaudeTimeoutError extends ClaudeFailedError {}

export interface ClaudeRequest<T extends z.ZodType> {
  /** What to do. */
  instructions: string;
  /** What to do it on. Sent separately, so text typed by the person or found online is not read as instructions. */
  input: object;
  schema: T;
  model?: string;
  /** How long it thinks. Left out, the default for the model. */
  effort?: "low" | "medium" | "high";
  /** Leave out for work that needs no web access: with no tools at all, a hostile page has nothing to reach. */
  tools?: ("WebSearch" | "WebFetch")[];
  timeoutMs: number;
  /** Told what Claude is doing as it does it. */
  onActivity?: (activity: string) => void;
  /** Given what each search and page came back with. */
  onRead?: (from: string, text: string) => void;
  signal?: AbortSignal;
}

export class Claude {
  private readonly billing: Config["billing"];
  private readonly command?: string[];

  constructor(billing: Config["billing"], command?: string[]) {
    this.billing = billing;
    this.command = command;
  }

  async check(): Promise<{ ready: boolean; detail: string }> {
    try {
      const { stdout } = await this.run(["auth", "status"], "", 30_000);
      const status = z.object({ loggedIn: z.boolean(), authMethod: z.string().optional() }).parse(JSON.parse(stdout));
      return status.loggedIn
        ? { ready: true, detail: `Signed in (${status.authMethod ?? "unknown"})` }
        : { ready: false, detail: "Claude Code is not signed in. Run `claude` once and sign in." };
    } catch (error) {
      return { ready: false, detail: (error as Error).message.slice(0, 300) };
    }
  }

  async ask<T extends z.ZodType>(request: ClaudeRequest<T>): Promise<z.output<T>> {
    const answer = fitTo(request.schema, await this.askRaw(request));
    if (answer === null) throw new ClaudeFailedError("Claude's answer did not have the expected shape");
    return answer;
  }

  /** The answer as Claude gave it, for callers that would rather repair it than reject it. */
  async askRaw(request: ClaudeRequest<z.ZodType>): Promise<unknown> {
    const tools = (request.tools ?? []).join(",");
    const args = [
      "-p",
      request.instructions,
      // One line per step, which is what makes it possible to show progress. Needs --verbose.
      "--output-format=stream-json",
      "--verbose",
      `--json-schema=${JSON.stringify(schemaForModel(request.schema))}`,
      // Pages it reads may try to give it orders. It can search and read the web, and nothing else:
      // no files, no shell, no connected accounts, and anything unexpected is refused.
      "--restricted",
      `--tools=${tools}`,
      ...(tools ? [`--allowedTools=${tools}`] : []),
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--permission-prompts=none",
      "--no-session-persistence",
      ...(request.effort ? [`--effort=${request.effort}`] : []),
      ...(request.model ? [`--model=${request.model}`] : []),
    ];
    let last: unknown = null;
    const asked = new Map<string, string>();
    const onLine = (line: string) => {
      const event = streamEvent.safeParse(parseJson(line)).data;
      if (event?.type === "result") last = event;
      for (const block of event?.message?.content ?? []) {
        const activity = describeTool(block);
        if (activity) request.onActivity?.(activity);
        const use = toolUse.safeParse(block).data;
        const from = use?.input.url ?? use?.input.query;
        if (use && from) asked.set(use.id, from);
        const read = toolResult.safeParse(block).data;
        const source = read && !read.is_error && asked.get(read.tool_use_id);
        if (source && read.content) request.onRead?.(source, read.content);
      }
    };
    const { stderr } = await this.run(args, JSON.stringify(request.input), request.timeoutMs, request.signal, onLine);
    if (/unknown option/i.test(stderr)) {
      throw new ClaudeUnavailableError("Claude Code is too old for this. Run `claude update`.");
    }

    const envelope = z
      .object({
        is_error: z.boolean().default(false),
        subtype: z.string().optional(),
        result: z.string().default(""),
        errors: z.array(z.string()).default([]),
        structured_output: z.unknown().optional(),
      })
      .safeParse(last);
    if (!envelope.success) throw new ClaudeFailedError(`Claude stopped without an answer. ${stderr.slice(0, 200)}`.trim());

    const { is_error, subtype, result, errors, structured_output } = envelope.data;
    if (is_error) throw classify([result, ...errors].filter(Boolean).join(" ") || subtype || "");
    if (structured_output === undefined) throw new ClaudeFailedError("Claude finished without giving an answer");
    return structured_output;
  }

  private run(args: string[], stdin: string, timeoutMs: number, signal?: AbortSignal, onLine?: (line: string) => void) {
    // Looked up every time, so installing Claude Code while the worker runs is noticed.
    const [program, ...prefix] = this.command ?? findClaude();
    return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(program!, [...prefix, ...args], {
        cwd: workspace(),
        env: childEnv(process.env, this.billing),
        windowsHide: true,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
        if (!onLine) return;
        // Lines arrive in pieces, so the unfinished end waits for the next one.
        const lines = stdout.split("\n");
        stdout = lines.pop()!;
        lines.forEach(onLine);
      });
      child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
      child.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") reject(new ClaudeUnavailableError("Claude Code is not installed on this laptop."));
        else if (signal?.aborted) reject(error);
        else if (error.name === "AbortError") reject(new ClaudeTimeoutError("Claude took too long and was stopped"));
        else reject(new ClaudeFailedError(`Claude could not be started (${error.code ?? error.name})`));
      });
      child.on("close", () => {
        if (stdout) onLine?.(stdout);
        resolve({ stdout, stderr });
      });
      // It may exit before reading its input; the close handler reports what happened.
      child.stdin.on("error", () => {});
      child.stdin.end(stdin);
    });
  }
}

const toolUse = z.object({
  type: z.literal("tool_use"),
  id: z.string().default(""),
  name: z.string(),
  input: z.object({ query: z.string().optional(), url: z.string().optional() }).catch({}),
});
const toolResult = z.object({
  type: z.literal("tool_result"),
  tool_use_id: z.string(),
  is_error: z.boolean().nullish(),
  content: z.union([z.string(), z.array(z.looseObject({ text: z.string().optional() })).transform((parts) => parts.map((part) => part.text ?? "").join("\n"))]).catch(""),
});
const streamEvent = z.looseObject({
  type: z.string(),
  message: z.object({ content: z.array(z.unknown()).catch([]) }).optional().catch(undefined),
});

function describeTool(block: unknown) {
  const tool = toolUse.safeParse(block).data;
  if (tool?.name === "WebSearch" && tool.input.query) return `Searching for "${tool.input.query}"`.slice(0, 200);
  if (tool?.name === "WebFetch" && tool.input.url) return `Reading ${tool.input.url.replace(/^https?:\/\/(www\.)?/, "")}`.slice(0, 200);
  if (tool?.name === "StructuredOutput") return "Writing it up";
  return null;
}

/** Failed runs report the reason as text, and the wording is the only signal there is. */
export function classify(message: string): Error {
  if (/(usage|session|weekly|5-hour|rate|hit your|reached your).{0,20}limit/i.test(message)) {
    return new ClaudeLimitError(message.slice(0, 200));
  }
  if (/log ?in|not authenticated|oauth|credential|authenticat/i.test(message)) {
    return new ClaudeUnavailableError("Claude Code is signed out. Run `claude` on this laptop and sign in.");
  }
  return new ClaudeFailedError(message.slice(0, 300) || "Claude reported an error");
}

const PASS_THROUGH = new Set(["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_GIT_BASH_PATH", "CLAUDE_CODE_OAUTH_TOKEN"]);

/**
 * Claude Code prefers an API key over the plan login when it sees one, which would quietly cost money.
 * It also behaves differently when it thinks another Claude session started it.
 */
export function childEnv(source: NodeJS.ProcessEnv, billing: Config["billing"]) {
  return Object.fromEntries(
    Object.entries(source).filter(([name]) => {
      const key = name.toUpperCase();
      if (key === "ANTHROPIC_API_KEY") return billing === "api-key";
      return PASS_THROUGH.has(key) || !/^(ANTHROPIC|CLAUDE)/.test(key);
    }),
  );
}

function findClaude(): string[] {
  // Points at another copy of Claude Code, or at a script standing in for it while trying things out.
  const chosen = process.env.APPLIER_CLAUDE;
  if (chosen) return /\.[mc]?[jt]s$/.test(chosen) ? [process.execPath, chosen] : [chosen];
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  const folders = [join(homedir(), ".local", "bin"), ...(process.env.PATH ?? "").split(delimiter)];
  const found = folders.filter(Boolean).map((folder) => join(folder, name)).find(existsSync);
  return [found ?? name];
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
