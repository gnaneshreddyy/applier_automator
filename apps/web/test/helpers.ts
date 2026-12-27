import { randomUUID } from "node:crypto";
import type { ApplicationResult, DraftedMessage, FindCareersResult, JobReport, Research, WriteOutreachPayload } from "@applier/shared";
import { connectEmbedded, connectPostgres, type Db } from "../src/server/db/client.ts";
import { user } from "../src/server/db/schema.ts";
import { createCode } from "../src/server/services/codes.ts";
import { claimJob, finishJob, type WorkerIdentity } from "../src/server/services/jobs.ts";
import { authenticateWorker, pairWorker, recordCheckIn } from "../src/server/services/workers.ts";
import type { OutgoingMessage, TelegramApi } from "../src/server/telegram/api.ts";

/** The embedded database by default. TEST_DATABASE_URL points the same tests at a real, migrated Postgres. */
export async function testDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  return url ? ((await connectPostgres(url, { max: Number(process.env.TEST_DATABASE_POOL ?? 5) })).db as Db) : connectEmbedded();
}

export async function addUser(db: Db, name = "Asha") {
  const id = randomUUID();
  await db.insert(user).values({ id, name, email: `${id}@example.test` });
  return id;
}

export async function addWorker(db: Db, userId: string): Promise<WorkerIdentity> {
  const paired = await pairWorker(db, await createCode(db, userId, "pair_worker"), "Test laptop");
  const worker = await authenticateWorker(db, `Bearer ${paired!.token}`);
  await recordCheckIn(db, worker!.id, { ready: true, detail: "" });
  return worker!;
}

export const found: FindCareersResult = {
  outcome: "found",
  companyName: "Stripe",
  roleHint: "backend intern",
  instructions: null,
  website: "https://stripe.com",
  careersUrl: "https://stripe.com/jobs",
  ats: "greenhouse",
  openings: "open",
  summary: "Hiring interns.",
};

export const researched: Research = {
  overview: "Payments for internet businesses.",
  snapshot: "Private, about 8,000 people",
  hiring: null,
  recent: [{ what: "Launched a new API", when: "Nov 2026", source: "https://stripe.com/blog" }],
  stack: [{ name: "Ruby", source: "https://stripe.com/blog" }],
  roles: [
    {
      title: "Backend Intern",
      location: "Bengaluru",
      url: "https://stripe.com/jobs/1",
      fit: "strong",
      why: "Matches the ledger project.",
      gaps: null,
    },
  ],
  people: [
    { name: "Sam Lee", title: "Engineering Manager", why: "Runs the team", profile: null, source: "https://stripe.com/blog", email: null },
  ],
  emailFormat: { pattern: "first.last", domain: "stripe.com", source: "https://stripe.com/blog" },
  angles: ["Both work on idempotent payments."],
  concerns: [],
};

export const written: ApplicationResult = {
  posting: null,
  requirements: [{ need: "Java", have: "yes", because: "Used at Ledgerly" }],
  resume: {
    sections: [
      {
        title: "Experience",
        entries: [{ title: "Backend Intern", subtitle: "Ledgerly", dates: "Jun 2026 - Aug 2026", place: null, link: null, bullets: [{ text: "Built a payments consumer in Java.", from: ["f1"] }] }],
        lines: [],
      },
    ],
  },
  coverNote: "Your post on idempotency keys is why I am applying.",
  answers: [{ question: "Will you need a visa?", answer: null, onForm: true }],
  flags: [],
};

/** Writes to everyone it is asked to, like the real one. */
export async function writeMessages(db: Db, worker: WorkerIdentity) {
  const { job } = await claimJob(db, worker);
  if (job?.type !== "write_outreach") throw new Error(`expected messages to write, got ${job?.type}`);
  const messages = (job.payload as WriteOutreachPayload).contacts.flatMap(({ id }): DraftedMessage[] =>
    (["email", "email_followup", "linkedin_note", "linkedin_applied", "linkedin_open"] as const).map((kind) => ({
      contactId: id,
      kind,
      subject: kind === "email" ? "Idempotency keys" : null,
      body: `A ${kind} for them.`,
      flags: [],
    })),
  );
  return finishJob(db, worker, job.id, job.leaseId, { status: "done", result: { messages } });
}

/** Takes a company all the way from the queue to finished research. */
export async function completeResearch(db: Db, worker: WorkerIdentity) {
  await claimAndReport(db, worker, { status: "done", result: found });
  await claimAndReport(db, worker, { status: "done", result: researched });
  return writeMessages(db, worker);
}

export async function claimAndReport(db: Db, worker: WorkerIdentity, report: JobReport) {
  const { job } = await claimJob(db, worker);
  if (!job) throw new Error("nothing to claim");
  return finishJob(db, worker, job.id, job.leaseId, report);
}

export class FakeTelegram implements TelegramApi {
  sent: (OutgoingMessage & { chatId: number; id: number })[] = [];
  files: { chatId: number; filename: string; bytes: Uint8Array }[] = [];
  settled: { messageId: number; html: string }[] = [];
  taps: (string | undefined)[] = [];
  async send(chatId: number, message: OutgoingMessage) {
    const id = 1000 + this.sent.length;
    this.sent.push({ ...message, chatId, id });
    return id;
  }
  async sendFile(chatId: number, file: { bytes: Uint8Array; filename: string }) {
    this.files.push({ chatId, ...file });
  }
  async settle(_chatId: number, messageId: number, html: string) {
    this.settled.push({ messageId, html });
  }
  async acknowledgeTap(_id: string, text?: string) {
    this.taps.push(text);
  }
  async username() {
    return "applier_test_bot";
  }
  get last() {
    return this.sent.at(-1);
  }
}
