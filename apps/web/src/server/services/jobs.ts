import {
  applicationResult,
  companyKey,
  findCareersResult,
  job as jobSchema,
  lanes,
  LEASE_MS,
  type Lane,
  levelLabel,
  roleById,
  type FindCareersResult,
  type Job,
  type JobReport,
  type JobType,
  type ApplicationResult,
  outreachResult,
  type PersonContext,
  type Research,
  research as researchResult,
  type WriteOutreachPayload,
  type WriterContext,
} from "@applier/shared";
import { and, asc, eq, inArray, lt, lte, or } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { job, question, target, type TargetStatus } from "../db/schema.ts";
import { factsAbout } from "./facts.ts";
import { applyForm, canFill, formPayload, INTERRUPTED, isForm, setForm, startFilling } from "./forms.ts";
import { giveUpOn, ownEdits, saveDrafts, syncContacts, unwritten } from "./outreach.ts";
import { getProfile, listSavedAnswers } from "./profile.ts";
import { addEvent, enqueue, isSetByHand, type Target } from "./targets.ts";

const MAX_ATTEMPTS = 3;
const STARTED: Record<JobType, string> = {
  find_careers: "Looking for the careers page",
  research_company: "Researching",
  write_application: "Tailoring the resume and answers",
  write_outreach: "Writing to people there",
  fill_form: "Filling in their form",
  submit_form: "Sending the application",
};
const isWriting = (type: JobType) => type === "write_application" || type === "write_outreach";
const retryDelayMs = (attempts: number) => 60_000 * 2 ** (attempts - 1);

export type Question = typeof question.$inferSelect;

/** What the person should hear about, sent only after the change is saved. */
export type Notice =
  | { kind: "target"; target: Target }
  /** Where the company's own form has got to. */
  | { kind: "form"; target: Target }
  | { kind: "questions"; target: Target; questions: Question[] };

export interface WorkerIdentity {
  id: string;
  userId: string;
  name: string;
}

/**
 * Hands the oldest runnable job to a worker. Jobs whose worker went quiet are picked up again, up to
 * MAX_ATTEMPTS, so closing the laptop halfway loses nothing.
 */
export async function claimJob(db: Db, worker: WorkerIdentity, lane: Lane = "claude"): Promise<{ job: Job | null; notices: Notice[] }> {
  const notices: Notice[] = [];
  for (;;) {
    const step = await db.transaction(async (tx) => {
      const now = new Date();
      const [next] = await tx
        .select()
        .from(job)
        .where(
          and(
            eq(job.userId, worker.userId),
            inArray(job.type, [...lanes[lane]]),
            or(
              and(eq(job.status, "queued"), lte(job.runAfter, now)),
              and(eq(job.status, "running"), lt(job.leaseUntil, now)),
            ),
          ),
        )
        .orderBy(asc(job.createdAt))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!next) return { done: true as const, job: null };

      if (next.type === "submit_form" && next.status === "running") {
        // The button may have been pressed already. Trying again could apply twice.
        await settle(tx, next.id, "failed", "Interrupted while sending");
        return { done: false as const, notice: { kind: "form" as const, target: await setForm(tx, next.targetId, INTERRUPTED, "Interrupted while sending the application") } };
      }
      if (next.attempts >= MAX_ATTEMPTS) {
        const failed = await fail(tx, next, "The laptop stopped partway through several times");
        return { done: false as const, notice: failed };
      }

      const leaseId = crypto.randomUUID();
      await tx
        .update(job)
        .set({
          status: "running",
          attempts: next.attempts + 1,
          leaseId,
          leaseUntil: new Date(now.getTime() + LEASE_MS),
          workerId: worker.id,
          note: null,
          activity: null,
        })
        .where(eq(job.id, next.id));
      const [t] = await tx.select().from(target).where(eq(target.id, next.targetId));
      if (!t?.research && isWriting(next.type)) {
        await settle(tx, next.id, "done");
        return { done: false as const, notice: null };
      }
      const payload = await payloadFor(tx, next, t!);
      if (!payload) {
        // Nothing left to do, for example because the person removed everyone it was going to write to.
        await settle(tx, next.id, "done");
        if (!isForm(next.type)) await finishWriting(tx, next.targetId);
        return { done: false as const, notice: null };
      }
      if (next.type === "write_outreach") {
        const { contacts } = payload as WriteOutreachPayload;
        await tx.update(job).set({ payload: { contactIds: contacts.map((c) => c.id) } }).where(eq(job.id, next.id));
      }
      if (isForm(next.type)) await addEvent(tx, next.targetId, `${STARTED[next.type]} on ${worker.name}`);
      else await moveTarget(tx, next.targetId, { status: isWriting(next.type) ? "writing" : "researching" }, `${STARTED[next.type]} on ${worker.name}`);
      return { done: true as const, job: jobSchema.parse({ id: next.id, leaseId, type: next.type, payload }) };
    });
    if (step.done) return { job: step.job, notices };
    if (step.notice) notices.push(step.notice);
  }
}

/** Returns false when this worker no longer holds the job, which tells it to stop. */
export async function heartbeat(db: Db, worker: WorkerIdentity, jobId: string, leaseId: string, activity?: string) {
  const extended = await db
    .update(job)
    .set({ leaseUntil: new Date(Date.now() + LEASE_MS), ...(activity && { activity }) })
    .where(held(worker, jobId, leaseId))
    .returning({ id: job.id });
  return extended.length > 0;
}

/** Returns null when this worker no longer holds the job; its report is then ignored. */
export async function finishJob(
  db: Db,
  worker: WorkerIdentity,
  jobId: string,
  leaseId: string,
  report: JobReport,
): Promise<{ notices: Notice[] } | null> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(job).where(held(worker, jobId, leaseId)).for("update");
    if (!current) return null;

    switch (report.status) {
      case "done": {
        const malformed = () => retryOrFail(tx, current, "The answer came back in an unexpected shape");
        if (current.type === "find_careers") {
          const result = findCareersResult.safeParse(report.result);
          if (!result.success) return malformed();
          await settle(tx, current.id, "done");
          return { notices: await applyCareers(tx, current.targetId, result.data) };
        }
        if (current.type === "research_company") {
          const result = researchResult.safeParse(report.result);
          if (!result.success) return malformed();
          await settle(tx, current.id, "done");
          return { notices: await applyResearch(tx, current.targetId, result.data) };
        }
        if (current.type === "write_application") {
          const result = applicationResult.safeParse(report.result);
          if (!result.success) return malformed();
          await settle(tx, current.id, "done");
          return { notices: await applyApplication(tx, current.targetId, result.data) };
        }
        if (isForm(current.type)) {
          const updated = await applyForm(tx, current, report.result);
          if (!updated) return malformed();
          await settle(tx, current.id, "done");
          return { notices: [{ kind: "form", target: updated }] };
        }
        const result = outreachResult.safeParse(report.result);
        if (!result.success) return malformed();
        await settle(tx, current.id, "done");
        await saveDrafts(tx, { id: current.targetId, userId: current.userId }, result.data.messages);
        await giveUpOn(tx, askedFor(current.payload));
        const people = new Set(result.data.messages.map((m) => m.contactId)).size;
        await addEvent(tx, current.targetId, `Messages written for ${count(people, "person", "people")}`);
        return { notices: await finishWriting(tx, current.targetId) };
      }
      case "needs_input": {
        await tx
          .update(job)
          .set({ status: "waiting", attempts: 0, leaseId: null, leaseUntil: null })
          .where(eq(job.id, current.id));
        const questions = await tx
          .insert(question)
          .values(
            report.questions.map((draft) => ({
              userId: current.userId,
              targetId: current.targetId,
              jobId: current.id,
              ...draft,
            })),
          )
          .returning();
        const updated = isForm(current.type)
          ? await setForm(tx, current.targetId, { state: "asking" }, `Their form asks ${count(questions.length, "thing")} only you know`)
          : await moveTarget(tx, current.targetId, { status: "needs_input" }, "Has a question for you");
        return { notices: [{ kind: "questions", target: updated, questions }] };
      }
      case "deferred": {
        await requeue(tx, current, report.retryInMs, report.reason, current.attempts - 1);
        return { notices: [] };
      }
      case "failed": {
        if (report.retryable) return retryOrFail(tx, current, report.error);
        return { notices: [await fail(tx, current, report.error)] };
      }
    }
  });
}

type JobRow = typeof job.$inferSelect;

const held = (worker: WorkerIdentity, jobId: string, leaseId: string) =>
  and(eq(job.id, jobId), eq(job.userId, worker.userId), eq(job.leaseId, leaseId), eq(job.status, "running"));

async function applyCareers(db: Db, targetId: string, result: FindCareersResult): Promise<Notice[]> {
  if (result.outcome === "not_found") {
    const updated = await moveTarget(
      db,
      targetId,
      { status: "not_found", summary: result.reason },
      "No careers page found",
    );
    return [{ kind: "target", target: updated }];
  }
  const { companyName, roleHint, instructions, website, careersUrl, ats, summary, openings } = result;
  const updated = await moveTarget(
    db,
    targetId,
    {
      status: openings === "none" ? "no_openings" : "queued",
      companyName,
      companyKey: companyKey(companyName) || companyName.toLowerCase(),
      roleHint,
      instructions,
      website,
      careersUrl,
      ats,
      summary,
    },
    openings === "none" ? "Careers page found, but nothing is open" : "Careers page found",
  );
  // Research uses a good share of a Claude plan, so with nothing open the person decides if it is worth it.
  if (openings === "none") return [{ kind: "target", target: updated }];
  await enqueue(db, updated, "research_company");
  return [];
}

async function applyResearch(db: Db, targetId: string, result: Research): Promise<Notice[]> {
  // Listed best first, so the first real match is the one to write for. The person can pick another.
  const [before] = await db.select().from(target).where(eq(target.id, targetId));
  const isSent = isSetByHand(before!.status) && before!.application !== null;
  const same = result.roles.find((r) => r.url === before!.role?.url);
  const role = isSent ? before!.role : (same ?? result.roles.find((r) => r.fit === "strong") ?? result.roles.find((r) => r.fit === "possible") ?? null);
  const updated = await moveTarget(
    db,
    targetId,
    { status: "writing", research: result, researchedAt: new Date(), role },
    `Research finished: ${count(result.roles.length, "matching role")}, ${count(result.people.length, "person", "people")} to reach`,
  );
  await syncContacts(db, updated, result);
  // A new pass over the same role leaves what was written, and perhaps edited, alone.
  if (!role || isSent || (same && before!.application)) return finishWriting(db, targetId);
  await db.update(target).set({ application: null }).where(eq(target.id, targetId));
  await enqueue(db, updated, "write_application");
  return [];
}

async function applyApplication(db: Db, targetId: string, result: ApplicationResult) {
  const [updated] = await db.update(target).set({ application: result }).where(eq(target.id, targetId)).returning();
  const open = result.answers.filter((a) => a.onForm && !a.answer).length;
  await addEvent(db, targetId, `Resume and answers written for ${updated!.role?.title ?? "the role"}${open ? `. ${count(open, "question needs", "questions need")} you` : ""}`);
  const notices = await finishWriting(db, targetId);
  // Filled in beside the messages being written. Nothing is sent until the person approves it.
  const isOpen = canFill(updated!) || (updated!.status === "writing" && updated!.form?.state !== "submitted");
  if (isOpen) await startFilling(db, updated!);
  return notices;
}

/** Goes on to the next people who still need something written, and says so once there are none. */
async function finishWriting(db: Db, targetId: string): Promise<Notice[]> {
  const [t] = await db.select().from(target).where(eq(target.id, targetId));
  if ((await unwritten(db, targetId)).length) {
    await enqueue(db, t!, "write_outreach");
    return [];
  }
  const wasInProgress = !isSetByHand(t!.status);
  const [updated] = wasInProgress ? await db.update(target).set({ status: "ready" }).where(eq(target.id, targetId)).returning() : [t];
  return wasInProgress ? [{ kind: "target", target: updated! }] : [];
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function personContext(db: Db, userId: string): Promise<PersonContext> {
  const p = await getProfile(db, userId);
  return {
    about: p.about ?? null,
    education: p.education ?? null,
    skills: p.skills ?? null,
    targetRoles: (p.roles ?? []).map(roleById).map((role) => ({ role: role.label, alsoCalled: role.titles })),
    targetLevels: (p.levels ?? []).map(levelLabel),
    targetLocations: p.targetLocations ?? null,
    workAuthorization: p.workAuthorization ?? null,
  };
}

const askedFor = (payload: unknown) => {
  const ids = (payload as { contactIds?: unknown } | null)?.contactIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
};

/** Put together when the job is taken. Null means there is nothing left to do. */
async function payloadFor(db: Db, next: JobRow, t: Target) {
  if (next.type === "find_careers") return next.payload;
  const { companyName, instructions, roleHint, website, careersUrl, research, role } = t;
  const person = await personContext(db, t.userId);
  if (next.type === "research_company") return { companyName, roleHint, instructions, website, careersUrl, person, answers: [] };

  if (!research) return null;
  const { facts, links } = await factsAbout(db, t.userId);
  if (isForm(next.type)) {
    const form = await formPayload(db, t);
    return form && { trustedHost: null, ...form, ...next.payload, person: { ...person, ...(await writerExtras(db, t.userId)) }, facts, research };
  }
  const writer = { ...person, ...(await writerExtras(db, t.userId)) };
  if (next.type === "write_application") {
    // Without a history to draw on, a resume could only be made up.
    return role && facts.length ? { companyName, instructions, role, research, person: writer, facts, resumeLinks: links } : null;
  }
  const waiting = await unwritten(db, t.id);
  const contacts = waiting.map((c) => ({ id: c.id, name: c.name, title: c.title, why: c.why, notes: c.notes, profile: c.profileUrl }));
  return contacts.length ? { companyName, instructions, role, research, person: writer, facts, contacts } : null;
}

async function writerExtras(db: Db, userId: string): Promise<Omit<WriterContext, keyof PersonContext>> {
  const [p, saved, edits] = await Promise.all([getProfile(db, userId), listSavedAnswers(db, userId), ownEdits(db, userId)]);
  return {
    name: p.fullName ?? "",
    links: [p.linkedinUrl, p.githubUrl, p.websiteUrl, p.xUrl].filter((url): url is string => Boolean(url)),
    availability: p.availability ?? null,
    compensation: p.compensation ?? null,
    writingSamples: p.writingSamples ?? null,
    ownEdits: edits,
    savedAnswers: saved.map(({ question, answer }) => ({ question, answer })),
  };
}

async function moveTarget(
  db: Db,
  targetId: string,
  changes: Partial<typeof target.$inferInsert> & { status: TargetStatus },
  event: string,
) {
  const [current] = await db.select({ status: target.status }).from(target).where(eq(target.id, targetId));
  const status = isSetByHand(current!.status) ? current!.status : changes.status;
  const [updated] = await db.update(target).set({ ...changes, status }).where(eq(target.id, targetId)).returning();
  await addEvent(db, targetId, event);
  return updated!;
}

async function settle(db: Db, jobId: string, status: "done" | "failed", note?: string) {
  await db.update(job).set({ status, note, activity: null, leaseId: null, leaseUntil: null }).where(eq(job.id, jobId));
}

async function retryOrFail(db: Db, current: JobRow, error: string): Promise<{ notices: Notice[] }> {
  if (current.attempts >= MAX_ATTEMPTS) return { notices: [await fail(db, current, error)] };
  await requeue(db, current, retryDelayMs(current.attempts), error, current.attempts);
  return { notices: [] };
}

async function requeue(db: Db, current: JobRow, delayMs: number, reason: string, attempts: number) {
  await db
    .update(job)
    .set({
      status: "queued",
      attempts: Math.max(0, attempts),
      runAfter: new Date(Date.now() + delayMs),
      leaseId: null,
      leaseUntil: null,
      note: reason,
      activity: null,
    })
    .where(eq(job.id, current.id));
  const minutes = Math.max(1, Math.round(delayMs / 60_000));
  if (isForm(current.type)) return void (await addEvent(db, current.targetId, `${reason}. Trying again in ${minutes} min`));
  await moveTarget(db, current.targetId, { status: isWriting(current.type) ? "writing" : "queued" }, `${reason}. Trying again in ${minutes} min`);
}

async function fail(db: Db, current: JobRow, error: string): Promise<Notice> {
  await settle(db, current.id, "failed", error);
  if (isForm(current.type)) {
    return { kind: "form", target: await setForm(db, current.targetId, { state: "stopped", reason: error.slice(0, 400), unknownHost: null }, `The form wasn't filled in: ${error}`) };
  }
  if (isWriting(current.type)) {
    // The research still stands, so the company is usable without the part that failed.
    const updated = await moveTarget(db, current.targetId, { status: "ready" }, `${current.type === "write_application" ? "The resume and answers" : "The messages"} couldn't be written: ${error}`);
    if (current.type === "write_application" && (await unwritten(db, current.targetId)).length) await enqueue(db, updated, "write_outreach");
    return { kind: "target", target: updated };
  }
  const updated = await moveTarget(db, current.targetId, { status: "failed", summary: error }, `Stopped: ${error}`);
  return { kind: "target", target: updated };
}
