import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ApplicationResult, Job, JobReport, OutreachResult, Research, ResearchPayload } from "@applier/shared";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const home = mkdtempSync(join(tmpdir(), "applier-"));
vi.stubEnv("APPLIER_HOME", home);
const { childEnv, Claude, classify, ClaudeLimitError, ClaudeUnavailableError } = await import("../src/claude.ts");
const { isPublic, listOpenings, toText } = await import("../src/posting.ts");
const { researchCompany } = await import("../src/jobs/research-company.ts");
const { runJob, runLoop } = await import("../src/loop.ts");

const fake = [process.execPath, fileURLToPath(new URL("./fake-claude.ts", import.meta.url))];
const record = join(home, "record.json");
const claude = new Claude("plan", fake);
const desk = { fill: vi.fn(), submit: vi.fn() };

const lookup: Job = {
  id: "j1",
  leaseId: "l1",
  type: "find_careers",
  payload: { companyName: "stripe", roleHint: null, instructions: null, rawText: "stripe", website: null, answers: [] },
};
const deep: Job = {
  id: "j2",
  leaseId: "l2",
  type: "research_company",
  payload: {
    companyName: "Stripe",
    roleHint: null,
    instructions: null,
    website: null,
    careersUrl: "https://stripe.com/jobs",
    person: { about: "PRIVATE-ABOUT", education: null, skills: null, targetRoles: [], targetLevels: [], targetLocations: null, workAuthorization: null },
    answers: [],
  },
};

const hub = (stillOurs = true) => ({
  claim: vi.fn(async (): Promise<Job | null> => null),
  heartbeat: vi.fn(async () => stillOurs),
  finish: vi.fn(async (_id: string, _lease: string, _report: JobReport) => {}),
});
const run = (job: Job, mode: string, options: { hub?: ReturnType<typeof hub>; heartbeatMs?: number } = {}) => {
  vi.stubEnv("FAKE_MODE", mode);
  return runJob(job, {
    hub: options.hub ?? hub(),
    claude,
    desk,
    models: { lookupModel: "sonnet" },
    signal: new AbortController().signal,
    heartbeatMs: options.heartbeatMs,
  });
};

beforeAll(() => {
  vi.stubEnv("FAKE_RECORD", record);
});
afterEach(() => {
  vi.stubEnv("FAKE_MODE", "found");
});

describe("running Claude", () => {
  it("allows web search and reading only, and keeps the person's text out of the command line", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-should-not-leak");
    await run(deep, "found");
    const seen = JSON.parse(readFileSync(record, "utf8"));
    expect(seen.args).toContain("--restricted");
    expect(seen.args).toContain("--tools=WebSearch,WebFetch");
    expect(seen.args).toContain("--strict-mcp-config");
    expect(seen.args.join(" ")).not.toContain("PRIVATE-ABOUT");
    expect(seen.stdin).toContain("PRIVATE-ABOUT");
    expect(seen.env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("only passes an API key on when told to bill it", () => {
    const source = { ANTHROPIC_API_KEY: "k", ANTHROPIC_BASE_URL: "x", CLAUDECODE: "1", CLAUDE_CONFIG_DIR: "d", PATH: "p" };
    expect(childEnv(source, "plan")).toEqual({ CLAUDE_CONFIG_DIR: "d", PATH: "p" });
    expect(childEnv(source, "api-key")).toEqual({ ANTHROPIC_API_KEY: "k", CLAUDE_CONFIG_DIR: "d", PATH: "p" });
  });

  it.each([
    ["You've hit your session limit", ClaudeLimitError],
    ["Claude usage limit reached. Your limit will reset at 5pm", ClaudeLimitError],
    ["Weekly limit reached", ClaudeLimitError],
    ["Invalid API key. Please run /login", ClaudeUnavailableError],
  ])("understands %j", (message, type) => expect(classify(message)).toBeInstanceOf(type));

  it("says when Claude Code is missing", async () => {
    const status = await new Claude("plan", [join(home, "missing.exe")]).check();
    expect(status).toEqual({ ready: false, detail: "Claude Code is not installed on this laptop." });
  });
});

describe("the openings on a job board", () => {
  const answer = (body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body));
  afterEach(() => vi.unstubAllGlobals());

  it("come with the company's own links, from a board or a page that links to one", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: URL) => {
      seen.push(url.href);
      if (url.hostname === "www.keka.com") return answer([{ id: 7, title: " Backend Intern ", description: "<p>Java</p>" }]);
      if (url.hostname === "boards-api.greenhouse.io") return answer({ jobs: [{ title: "SDE", absolute_url: "https://job-boards.greenhouse.io/acme/jobs/1", location: { name: "Pune" } }] });
      return answer('<script src="https:\\/\\/boards.greenhouse.io\\/embed\\/job_board\\/js?for=acme"></script>');
    });
    const { signal } = new AbortController();
    expect(await listOpenings("https://www.keka.com/careers", signal)).toEqual([{ title: "Backend Intern", location: null, url: "https://www.keka.com/careers/jobdetails/7", text: "Java" }]);
    expect(await listOpenings("https://example.com/careers", signal)).toEqual([{ title: "SDE", location: "Pune", url: "https://job-boards.greenhouse.io/acme/jobs/1" }]);
    expect(seen.at(-1)).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs");
  });

  it("are empty when the board can't be read", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 500 }));
    expect(await listOpenings("https://jobs.lever.co/acme", new AbortController().signal)).toEqual([]);
  });
});

describe("jobs", () => {
  it("finds a careers page", async () => {
    expect(await run(lookup, "found")).toMatchObject({ status: "done", result: { outcome: "found", ats: "greenhouse" } });
  });

  it("asks when the name is ambiguous, and does not once answered", async () => {
    expect(await run(lookup, "ambiguous")).toEqual({
      status: "needs_input",
      questions: [{ prompt: "Which Mercury?", options: ["The bank", "The insurer"] }],
    });
    const answered: Job = { ...lookup, payload: { ...lookup.payload, answers: [{ question: "Which?", answer: "The bank" }] } } as Job;
    expect(await run(answered, "ambiguous")).toMatchObject({ status: "done" });
  });

  it("keeps good research and drops items without a real link", async () => {
    const report = await run(deep, "found");
    expect(report).toMatchObject({
      status: "done",
      result: {
        recent: [{ what: "Launched an API" }],
        roles: [{ title: "Backend Intern" }],
        people: [{ name: "Sam Lee", profile: null }],
        emailFormat: null,
      },
    });
    expect((report as { result: { roles: unknown[] } }).result.roles).toHaveLength(1);
  });

  beforeEach(() => void vi.stubGlobal("fetch", async () => new Response("", { status: 404 })));
  afterEach(() => vi.unstubAllGlobals());

  it("writes up what it has read when research runs out of time", async () => {
    vi.stubEnv("FAKE_MODE", "stuck");
    const report = await researchCompany(claude, deep.payload as ResearchPayload, { signal: new AbortController().signal, onActivity: () => {}, lookMs: 1500 });
    expect(report).toMatchObject({ status: "done", result: { roles: [{ title: "Backend Intern" }] } });
    const seen = JSON.parse(readFileSync(record, "utf8"));
    expect(JSON.parse(seen.stdin).pages).toEqual([{ from: "https://www.stripe.com/jobs", text: "Backend Intern, Bengaluru" }]);
    // What was read may try to give orders, so this step has nothing to act with.
    expect(seen.args).toContain("--tools=");
  });

  const person = {
    name: "Rohan", about: null, education: null, skills: "Java", targetRoles: [], targetLevels: [], targetLocations: null, workAuthorization: null,
    links: [], availability: null, compensation: null, writingSamples: null, ownEdits: [], savedAnswers: [],
  };
  const facts = [
    { id: "f1", section: "Experience", text: "Backend Intern, Ledgerly" },
    { id: "f2", section: "Experience", text: "- Built a payments consumer in Java" },
  ];
  const known: Research = { overview: "x", snapshot: null, hiring: null, recent: [], stack: [], roles: [], people: [], emailFormat: null, angles: [], concerns: [] };
  const role = { title: "Backend Intern", location: null, url: "https://127.0.0.1/jobs/1", fit: "strong" as const, why: "x", gaps: null };

  it("undoes invented resume lines and rewrites a stock phrase", async () => {
    const job: Job = { id: "j3", leaseId: "l3", type: "write_application", payload: { companyName: "Stripe", instructions: null, role, research: known, person, facts, resumeLinks: [] } };
    const report = (await run(job, "found")) as { status: string; result: ApplicationResult };
    expect(report.status).toBe("done");
    expect(report.result.resume.sections[0]!.entries[0]!.bullets[0]!.text).toBe("Built a payments consumer in Java");
    expect(report.result.coverNote).toBe("I built a payments consumer in Java.");
    expect(report.result.flags).toEqual([expect.stringContaining("Kept your own wording")]);
  });

  it("writes to each contact, and shortens a note LinkedIn would cut", async () => {
    const contacts = [{ id: "c1", name: "Sam", title: "EM", why: null, notes: null, profile: null }];
    const job: Job = { id: "j4", leaseId: "l4", type: "write_outreach", payload: { companyName: "Stripe", instructions: null, role: null, research: known, person, facts, contacts } };
    const report = (await run(job, "found")) as { result: OutreachResult };
    expect(report.result.messages.map((m) => m.kind)).toEqual(["email", "email_followup", "linkedin_note", "linkedin_applied", "linkedin_open"]);
    expect(report.result.messages[2]).toMatchObject({ body: "I built a payments consumer in Java.", flags: [] });
    expect(JSON.parse(readFileSync(record, "utf8")).args).toContain("--tools=");
  });

  it("passes on what Claude is doing", async () => {
    const h = hub();
    await run(deep, "slow", { hub: h, heartbeatMs: 100 });
    expect(h.heartbeat).toHaveBeenCalledWith("j2", "l2", "Reading stripe.com/jobs");
  });

  it("only reads postings from public addresses", async () => {
    for (const bad of ["https://127.0.0.1/x", "https://[::1]/x", "http://example.com/x", "https://localhost/x"]) {
      expect(await isPublic(new URL(bad)), bad).toBe(false);
    }
    expect(toText("<p>We need:</p><ul><li>Java &amp; Kafka</li></ul><script>x</script>")).toBe("We need:\n\n- Java & Kafka");
  });

  it("waits, rather than fails, on a plan limit or a lost login", async () => {
    expect(await run(lookup, "limit")).toMatchObject({ status: "deferred", retryInMs: 30 * 60_000 });
    expect(await run(lookup, "login")).toMatchObject({ status: "deferred" });
  });

  it("reports nonsense as a retryable failure", async () => {
    expect(await run(lookup, "garbage")).toMatchObject({ status: "failed", retryable: true });
    expect(await run(lookup, "no_answer")).toMatchObject({ status: "failed", error: "No valid output" });
  });

  it("stops Claude when the job is taken away", async () => {
    const started = Date.now();
    expect(await run(lookup, "hang", { hub: hub(false), heartbeatMs: 300 })).toBe("taken_away");
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

describe("the loop", () => {
  it("runs a job, reports it, and survives a dropped connection", async () => {
    vi.stubEnv("FAKE_MODE", "found");
    const stop = new AbortController();
    const h = hub();
    h.claim
      .mockRejectedValueOnce(new Error("Could not reach applier.test"))
      .mockResolvedValueOnce(lookup)
      .mockImplementation(async () => (stop.abort(), null));
    const lines: string[] = [];
    await runLoop({ hub: h, claude, desk, models: { lookupModel: "sonnet" }, signal: stop.signal, log: (l) => lines.push(l), pollMs: 5 });
    expect(h.finish).toHaveBeenCalledWith("j1", "l1", expect.objectContaining({ status: "done" }));
    expect(lines[0]).toBe("Could not reach applier.test. Still trying.");
    expect(lines).toContain("stripe (finding careers page): done");
  });

  it("tells the hub when Claude is signed out", async () => {
    vi.stubEnv("FAKE_MODE", "signed_out");
    const stop = new AbortController();
    const h = hub();
    h.claim.mockImplementation(async () => (stop.abort(), null));
    await runLoop({ hub: h, claude, desk, models: { lookupModel: "sonnet" }, signal: stop.signal, log: () => {}, pollMs: 5 });
    expect(h.claim).toHaveBeenCalledWith({ ready: false, detail: expect.stringContaining("not signed in") }, "claude");
  });
});
