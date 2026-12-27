import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const configSchema = z.object({
  hubUrl: z.url(),
  token: z.string(),
  /**
   * "plan" uses the Claude login on this laptop and hides any API key from it, so nothing is ever billed
   * by accident. "api-key" uses ANTHROPIC_API_KEY instead.
   */
  billing: z.enum(["plan", "api-key"]).default("plan"),
  /** Model for researching a company. A quick one, so it is done within minutes. */
  researchModel: z.string().default("sonnet"),
  /** Model for resumes and messages. Left out, the default for your plan. */
  writingModel: z.string().optional(),
  /** Model for quick lookups. */
  lookupModel: z.string().default("sonnet"),
});
export type Config = z.output<typeof configSchema>;

const directory = process.env.APPLIER_HOME ?? join(homedir(), ".applier");
export const configPath = join(directory, "worker.json");

/** Lets one worker process serve another account or site as soon as this computer is connected to it. */
export const rawConfig = () => (existsSync(configPath) ? readFileSync(configPath, "utf8") : null);

export function readConfig(): Config | null {
  if (!existsSync(configPath)) return null;
  const parsed = configSchema.safeParse(JSON.parse(readFileSync(configPath, "utf8")));
  if (!parsed.success) throw new Error(`${configPath} is damaged. Delete it and connect this laptop again.`);
  return parsed.data;
}

export function writeConfig(changes: Pick<Config, "hubUrl" | "token">) {
  const config = configSchema.parse({ ...readConfig(), ...changes });
  mkdirSync(directory, { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

/** An empty folder for Claude to run in, so it never picks up files or settings from a project. */
export function workspace() {
  const path = join(directory, "workspace");
  mkdirSync(path, { recursive: true });
  return path;
}
