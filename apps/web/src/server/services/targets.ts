import { companyKey, lanes, parseRequest, type JobType } from "@applier/shared";
import { and, count, desc, eq, getTableColumns, inArray, max, notInArray } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { nextSteps } from "../../next-steps.ts";
import { job, question, target, targetEvent, type TargetStatus } from "../db/schema.ts";
import { dropUnsent, listContacts } from "./outreach.ts";

export type Target = typeof target.$inferSelect;

/** Statuses a person sets by hand. */
export const manualStatuses = ["applied", "interviewing", "offer", "rejected", "closed"] as const;
export type ManualStatus = (typeof manualStatuses)[number];

const FINISHED: TargetStatus[] = ["not_found", "no_openings", "failed", "rejected", "closed"];
const ENDED: TargetStatus[] = ["rejected", "closed"];
const LIVE_JOB = ["queued", "running", "waiting"] as const;
/** Where the person said things stand. Work that runs afterwards must not change it. */
export const isSetByHand = (status: TargetStatus) => (manualStatuses as readonly TargetStatus[]).includes(status);

const own = (userId: string, targetId: string) => and(eq(target.id, targetId), eq(target.userId, userId));

/**
 * Adds a company and queues the search for its careers page.
 * Returns the existing entry when the same company and role is already in progress, and null when the
 * text has no company in it.
 */
export async function createTarget(db: Db, userId: string, text: string, source: Target["source"]) {
  const rawText = text.trim().slice(0, 4000);
  const parsed = parseRequest(rawText);
  if (!parsed) return null;
  const key = companyKey(parsed.companyName) || parsed.companyName.toLowerCase();

  const active = await db
    .select()
    .from(target)
    .where(and(eq(target.userId, userId), eq(target.companyKey, key), notInArray(target.status, FINISHED)))
    .orderBy(desc(target.createdAt));
  const existing = active.find((t) => !parsed.roleHint || t.roleHint?.toLowerCase() === parsed.roleHint.toLowerCase());
  if (existing) return { target: existing, isNew: false };

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(target)
      .values({ userId, companyKey: key, rawText, source, ...parsed })
      .returning();
    await addEvent(tx, created!.id, source === "telegram" ? "Added from Telegram" : "Added from the website");
    await enqueue(tx, created!, "find_careers");
    return { target: created!, isNew: true };
  });
}

/**
 * Runs a company again: "lookup" starts from the careers page, "research" goes straight to the research
 * (for a company with nothing open that is still worth writing to). Does nothing if work is under way.
 */
export async function rerunTarget(db: Db, userId: string, targetId: string, from: "lookup" | "research") {
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(target).where(own(userId, targetId)).for("update");
    if (!found) return false;
    await dropForm(tx, targetId);
    if ((await hasLiveJob(tx, targetId)) || (from === "research" && !found.careersUrl)) return false;
    // Checking an application again is not a reason to forget it was sent. A closed one is reopened.
    if (!isSetByHand(found.status) || ENDED.includes(found.status)) {
      await tx.update(target).set({ status: "queued", form: cleared(found.form) }).where(eq(target.id, targetId));
    }
    await addEvent(tx, targetId, from === "research" ? "Research requested" : "Checking again");
    await enqueue(tx, found, from === "research" ? "research_company" : "find_careers");
    return true;
  });
}

/** Lets go of a form that waits for an answer or its turn. One being filled in or sent right now is left to finish. */
async function dropForm(db: Db, targetId: string) {
  const dropped = await db
    .update(job)
    .set({ status: "cancelled", leaseId: null, leaseUntil: null })
    .where(and(eq(job.targetId, targetId), inArray(job.type, [...lanes.forms]), inArray(job.status, ["queued", "waiting"])))
    .returning({ id: job.id });
  if (!dropped.length) return;
  await db
    .update(question)
    .set({ status: "withdrawn" })
    .where(and(inArray(question.jobId, dropped.map((d) => d.id)), eq(question.status, "open")));
}

/** An application sent through the form stays on record, whatever is written afterwards. */
const cleared = (form: Target["form"]) => (form?.state === "submitted" ? form : null);

const hasLiveJob = async (db: Db, targetId: string) => {
  const [live] = await db.select({ id: job.id }).from(job).where(and(eq(job.targetId, targetId), inArray(job.status, [...LIVE_JOB])));
  return Boolean(live);
};

/** Writes everything again, for the role given or for the same one. */
export async function rewriteFor(db: Db, userId: string, targetId: string, roleUrl: string | null) {
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(target).where(own(userId, targetId)).for("update");
    const role = roleUrl ? found?.research?.roles.find((r) => r.url === roleUrl) : found?.role;
    if (!found || !role) return false;
    await dropForm(tx, targetId);
    if (await hasLiveJob(tx, targetId)) return false;
    const isNewRole = role.url !== found.role?.url;
    const [updated] = await tx
      .update(target)
      .set({ role, form: cleared(found.form), ...(isNewRole && { application: null }), ...(!isSetByHand(found.status) && { status: "writing" as const }) })
      .where(eq(target.id, targetId))
      .returning();
    if (isNewRole) await dropUnsent(tx, targetId);
    await addEvent(tx, targetId, `Writing for ${role.title}`);
    await enqueue(tx, updated!, "write_application");
    return true;
  });
}

const MANUAL_EVENT: Record<ManualStatus, string> = {
  applied: "Marked as applied",
  interviewing: "Marked as interviewing",
  offer: "Marked as offer received",
  rejected: "Marked as rejected",
  closed: "Closed",
};

/** A person's own word on where things stand wins over anything still running. */
export async function setTargetStatus(db: Db, userId: string, targetId: string, status: ManualStatus) {
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(target)
      .set({ status, ...(status === "applied" && { appliedAt: new Date() }) })
      .where(own(userId, targetId))
      .returning();
    if (!updated) return null;
    await addEvent(tx, targetId, MANUAL_EVENT[status]);
    await dropForm(tx, targetId);
    if (updated.form && updated.form.state !== "submitted") await tx.update(target).set({ form: null }).where(eq(target.id, targetId));
    // Messages are still wanted after applying. Only an ending stops the work.
    if (!ENDED.includes(status)) return updated;
    await tx
      .update(job)
      .set({ status: "cancelled", leaseId: null, leaseUntil: null })
      .where(and(eq(job.targetId, targetId), inArray(job.status, [...LIVE_JOB])));
    await tx
      .update(question)
      .set({ status: "withdrawn" })
      .where(and(eq(question.targetId, targetId), eq(question.status, "open")));
    return updated;
  });
}

/** Takes back "applied" when it was pressed too early. Not for one the company's site confirmed. */
export async function notApplied(db: Db, userId: string, targetId: string) {
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(target).where(own(userId, targetId)).for("update");
    if (found?.status !== "applied" || found.form?.state === "submitted") return false;
    await tx.update(target).set({ status: "ready", appliedAt: null }).where(eq(target.id, targetId));
    await addEvent(tx, targetId, "Marked as not applied yet");
    return true;
  });
}

export async function deleteTarget(db: Db, userId: string, targetId: string) {
  const deleted = await db.delete(target).where(own(userId, targetId)).returning({ id: target.id });
  return deleted.length > 0;
}

export async function listTargets(db: Db, userId: string) {
  // The research and drafts are large, and a list refreshed every few seconds has no use for them.
  const { research: _research, application: _application, ...columns } = getTableColumns(target);
  const targets = await db.select(columns).from(target).where(eq(target.userId, userId)).orderBy(desc(target.updatedAt));
  if (!targets.length) return [];
  const live = await db
    .select({ targetId: job.targetId, type: job.type, activity: job.activity })
    .from(job)
    .where(and(eq(job.userId, userId), inArray(job.status, ["queued", "running"])));
  const contacts = await listContacts(db, userId);
  const latest = db
    .select({ targetId: targetEvent.targetId, at: max(targetEvent.createdAt).as("at") })
    .from(targetEvent)
    .innerJoin(target, eq(target.id, targetEvent.targetId))
    .where(eq(target.userId, userId))
    .groupBy(targetEvent.targetId)
    .as("latest");
  const events = await db
    .select({ targetId: targetEvent.targetId, message: targetEvent.message, createdAt: targetEvent.createdAt })
    .from(targetEvent)
    .innerJoin(latest, and(eq(latest.targetId, targetEvent.targetId), eq(latest.at, targetEvent.createdAt)));
  const byTarget = new Map(events.map((event) => [event.targetId, event]));
  return targets.map((t) => ({
    ...t,
    lastEvent: byTarget.get(t.id) ?? null,
    isWorking: live.some((j) => j.targetId === t.id),
    activity: live.find((j) => j.targetId === t.id && j.activity)?.activity ?? null,
    steps: nextSteps({ ...t, isApplying: isApplying(live.filter((j) => j.targetId === t.id)) }, contacts.filter((c) => c.targetId === t.id)),
  }));
}

export async function getTarget(db: Db, userId: string, targetId: string) {
  const [found] = await db.select().from(target).where(own(userId, targetId));
  if (!found) return null;
  const [events, live, contacts, questions] = await Promise.all([
    db.select().from(targetEvent).where(eq(targetEvent.targetId, targetId)).orderBy(desc(targetEvent.createdAt)),
    db
      .select({ type: job.type, status: job.status, activity: job.activity, note: job.note })
      .from(job)
      .where(and(eq(job.targetId, targetId), inArray(job.status, ["queued", "running"]))),
    listContacts(db, userId, targetId),
    db
      .select()
      .from(question)
      .where(and(eq(question.targetId, targetId), eq(question.status, "open")))
      .orderBy(question.createdAt),
  ]);
  return { ...found, events, live, contacts, questions, steps: nextSteps({ ...found, isApplying: isApplying(live) }, contacts) };
}

const isApplying = (live: { type: JobType }[]) => live.some((j) => (lanes.forms as readonly JobType[]).includes(j.type));

export async function countWaitingJobs(db: Db, userId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(job)
    .where(and(eq(job.userId, userId), eq(job.status, "queued")));
  return row?.n ?? 0;
}

export async function addEvent(db: Db, targetId: string, message: string) {
  // The database clock gives every event in one transaction the same time; this keeps them in order.
  await db.insert(targetEvent).values({ targetId, message, createdAt: new Date() });
}

/**
 * Queues work on a company. Only what the lookup needs is stored; the rest is put together when a worker takes the
 * job, so edits made while it waits still count. Does nothing when the same work is already queued or running.
 */
export async function enqueue(db: Db, t: Target, type: JobType, extra: Record<string, unknown> = {}) {
  const { companyName, roleHint, instructions, rawText, website } = t;
  const payload = type === "find_careers" ? { companyName, roleHint, instructions, rawText, website, answers: [] } : extra;
  await db.insert(job).values({ userId: t.userId, targetId: t.id, type, payload }).onConflictDoNothing();
}
