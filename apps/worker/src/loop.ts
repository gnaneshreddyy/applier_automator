import { HEARTBEAT_MS, type Job, type JobReport, type Lane } from "@applier/shared";
import { ClaudeLimitError, ClaudeUnavailableError, type Claude } from "./claude.ts";
import type { Config } from "./config.ts";
import type { FormDesk } from "./forms/desk.ts";
import { HubError, type Hub } from "./hub.ts";
import { findCareers } from "./jobs/find-careers.ts";
import { researchCompany } from "./jobs/research-company.ts";
import { writeApplication } from "./jobs/write-application.ts";
import { writeOutreach } from "./jobs/write-outreach.ts";

/** Two laptops checking this often all month stay well inside free hosting limits. */
const POLL_MS = 20_000;
/** How often a change in what is happening is passed on, at most. */
const ACTIVITY_MS = 5000;
const LIMIT_WAIT_MS = 30 * 60_000;
const RECHECK_READY_MS = 10 * 60_000;
const RECHECK_NOT_READY_MS = 30_000;

type Models = Pick<Config, "lookupModel" | "writingModel"> & Partial<Pick<Config, "researchModel">>;

export interface LoopOptions {
  hub: Pick<Hub, "claim" | "heartbeat" | "finish">;
  claude: Claude;
  models: Models;
  desk: Pick<FormDesk, "fill" | "submit">;
  /** Which kind of work this loop takes. Two run side by side. */
  lane?: Lane;
  signal: AbortSignal;
  log: (message: string) => void;
  pollMs?: number;
  heartbeatMs?: number;
}

/** Checks in with the hub, runs one job at a time, and keeps going until told to stop. */
export async function runLoop({ hub, claude, models, desk, lane = "claude", signal, log, pollMs = POLL_MS, heartbeatMs }: LoopOptions) {
  let status = await claude.check();
  let checkedAt = Date.now();
  let lastSaid = "";
  const say = (message: string) => {
    if (message !== lastSaid) log(message);
    lastSaid = message;
  };

  while (!signal.aborted) {
    if (Date.now() - checkedAt > (status.ready ? RECHECK_READY_MS : RECHECK_NOT_READY_MS)) {
      status = await claude.check();
      checkedAt = Date.now();
    }
    try {
      const job = await hub.claim(status, lane);
      if (job) {
        say(`${describe(job)}: started`);
        const report = await runJob(job, { hub, claude, models, desk, signal, heartbeatMs });
        if (report === "taken_away") {
          say(`${describe(job)}: stopped, no longer needed`);
        } else {
          await hub.finish(job.id, job.leaseId, report);
          say(`${describe(job)}: ${outcome(report)}`);
        }
        checkedAt = 0; // A job may have revealed that Claude is signed out.
        continue;
      }
      // The other loop already says how things stand.
      if (lane === "claude") say(status.ready ? "Connected. Waiting for companies." : status.detail);
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof HubError && (error.status === 401 || error.status === 426)) throw error;
      if (lane === "claude") say(`${(error as Error).message}. Still trying.`);
    }
    await sleep(pollMs, signal);
  }
}

type JobContext = Pick<LoopOptions, "hub" | "claude" | "models" | "desk" | "signal" | "heartbeatMs">;

export async function runJob(
  job: Job,
  { hub, claude, models, desk, signal, heartbeatMs = HEARTBEAT_MS }: JobContext,
): Promise<JobReport | "taken_away"> {
  const takenAway = new AbortController();
  let activity: string | undefined;
  let sent: string | undefined;
  let lastBeat = Date.now();
  const beat = setInterval(async () => {
    const isDue = Date.now() - lastBeat >= heartbeatMs;
    if (!isDue && activity === sent) return;
    lastBeat = Date.now();
    sent = activity;
    if (!(await hub.heartbeat(job.id, job.leaseId, activity))) takenAway.abort();
  }, Math.min(ACTIVITY_MS, heartbeatMs));

  try {
    const options = { signal: AbortSignal.any([signal, takenAway.signal]), onActivity: (now: string) => void (activity = now) };
    switch (job.type) {
      case "find_careers":
        return await findCareers(claude, job.payload, { ...options, model: models.lookupModel });
      case "research_company":
        return await researchCompany(claude, job.payload, { ...options, model: models.researchModel });
      case "write_application":
        return await writeApplication(claude, job.payload, { ...options, model: models.writingModel });
      case "write_outreach":
        return await writeOutreach(claude, job.payload, { ...options, model: models.writingModel });
      case "fill_form":
        return await desk.fill(job.payload, { ...options, model: models.writingModel });
      case "submit_form":
        return await desk.submit(job.payload, { ...options, model: models.writingModel });
    }
  } catch (error) {
    if (takenAway.signal.aborted) return "taken_away";
    if (signal.aborted) return { status: "deferred", reason: "The laptop was stopped", retryInMs: 1000 };
    return reportFor(error as Error);
  } finally {
    clearInterval(beat);
  }
}

function reportFor(error: Error): JobReport {
  if (error instanceof ClaudeLimitError) {
    return { status: "deferred", reason: "Your Claude plan's limit was reached", retryInMs: LIMIT_WAIT_MS };
  }
  if (error instanceof ClaudeUnavailableError) {
    return { status: "deferred", reason: error.message.replace(/\.$/, ""), retryInMs: 2 * 60_000 };
  }
  return { status: "failed", error: error.message.slice(0, 1000), retryable: true };
}

const WORK: Record<Job["type"], string> = {
  find_careers: "finding careers page",
  research_company: "research",
  write_application: "writing the application",
  write_outreach: "writing messages",
  fill_form: "filling in their form",
  submit_form: "sending the application",
};
const describe = (job: Job) => `${job.payload.companyName} (${WORK[job.type]})`;

function outcome(report: JobReport) {
  switch (report.status) {
    case "done":
      return "done";
    case "needs_input":
      return "asked you a question";
    case "deferred":
      return `waiting. ${report.reason}`;
    case "failed":
      return `failed. ${report.error}`;
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
