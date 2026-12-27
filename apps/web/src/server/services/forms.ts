import { fillFormResult, lanes, submitFormResult, type FormState, type JobType } from "@applier/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { reviewKey } from "../../review-key.ts";
import { job, target } from "../db/schema.ts";
import { resumePdf } from "./application.ts";
import { getProfile } from "./profile.ts";
import { addEvent, enqueue, isSetByHand, type Target } from "./targets.ts";

export const isForm = (type: JobType) => (lanes.forms as readonly JobType[]).includes(type);
const own = (userId: string, targetId: string) => and(eq(target.id, targetId), eq(target.userId, userId));

export async function setForm(db: Db, targetId: string, form: FormState | null, event: string) {
  const [updated] = await db.update(target).set({ form }).where(eq(target.id, targetId)).returning();
  await addEvent(db, targetId, event);
  return updated!;
}

/** Whether a form can be filled in for this company now. One application is never sent twice. */
export const canFill = (t: Target) => t.status === "ready" && Boolean(t.application && t.role) && t.form?.state !== "submitted";

/** Started by itself once the resume is written, and by hand after that. */
export async function startFilling(db: Db, t: Target, trustedHost: string | null = null) {
  const p = await getProfile(db, t.userId);
  if (!p.fullName || !p.contactEmail) return setForm(db, t.id, { state: "stopped", reason: "Your profile needs your full name and email first", unknownHost: null }, "The form needs your name and email");
  await db.update(target).set({ form: null }).where(eq(target.id, t.id));
  await enqueue(db, t, "fill_form", { trustedHost });
}

export async function fillForm(db: Db, userId: string, targetId: string, trustedHost: string | null) {
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(target).where(own(userId, targetId)).for("update");
    if (!found || !canFill(found)) return false;
    // Only the host that was shown can be vouched for.
    const isShown = found.form?.state === "stopped" && found.form.unknownHost === trustedHost;
    await startFilling(tx, found, isShown ? trustedHost : null);
    return true;
  });
}

/** Sends exactly what the person was looking at when they approved it. */
export async function approveForm(db: Db, userId: string, targetId: string, key: string) {
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(target).where(own(userId, targetId)).for("update");
    if (!found || !canFill(found) || found.form?.state !== "review" || found.form.review.todo.length || reviewKey(found.form.review) !== key) return false;
    const { fields, agrees, host } = found.form.review;
    const live = await tx.select({ id: job.id }).from(job).where(and(eq(job.targetId, targetId), inArray(job.type, [...lanes.forms]), inArray(job.status, ["queued", "running", "waiting"])));
    if (live.length) return false;
    await enqueue(tx, found, "submit_form", { approved: fields, agrees, trustedHost: host });
    await addEvent(tx, targetId, "You approved the application");
    return true;
  });
}

/** The site said it has the application, whoever pressed the button. */
export async function recordSubmitted(db: Db, userId: string, targetId: string, proof: string) {
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(target).where(own(userId, targetId)).for("update");
    if (!found || found.form?.state === "submitted") return null;
    const at = new Date();
    const [updated] = await tx
      .update(target)
      .set({ form: { state: "submitted", proof: proof.slice(0, 300), at: at.toISOString() }, appliedAt: at, ...(!isSetByHand(found.status) && { status: "applied" as const }) })
      .where(eq(target.id, targetId))
      .returning();
    await addEvent(tx, targetId, `Applied. Their site said: ${proof.slice(0, 200)}`);
    return updated!;
  });
}

/** What the person needs from the hub's side to fill the form in, or null when it no longer can be. */
export async function formPayload(db: Db, t: Target) {
  if (!canFill(t) && t.status !== "writing") return null;
  const [p, file] = await Promise.all([getProfile(db, t.userId), resumePdf(db, t.userId, t.id)]);
  if (!t.application || !t.role || !file || !p.fullName || !p.contactEmail) return null;
  return {
    targetId: t.id,
    companyName: t.companyName,
    roleTitle: t.role.title,
    url: t.role.url,
    companyUrls: [t.website, t.careersUrl].filter((url): url is string => Boolean(url)),
    contact: {
      fullName: p.fullName,
      email: p.contactEmail,
      phone: p.phone ?? null,
      location: p.location ?? null,
      linkedin: p.linkedinUrl ?? null,
      github: p.githubUrl ?? null,
      website: p.websiteUrl ?? null,
      x: p.xUrl ?? null,
    },
    resume: { filename: file.filename, base64: Buffer.from(file.bytes).toString("base64") },
    coverNote: t.application.coverNote,
    prepared: t.application.answers,
  };
}

/** Saves what came of filling in or sending. Null when the answer makes no sense. */
export async function applyForm(db: Db, current: { targetId: string; userId: string; type: JobType }, result: unknown): Promise<Target | null> {
  if (current.type === "fill_form") {
    const parsed = fillFormResult.safeParse(result);
    if (!parsed.success) return null;
    if (parsed.data.outcome === "stopped") {
      const { reason, unknownHost } = parsed.data;
      return setForm(db, current.targetId, { state: "stopped", reason, unknownHost }, `The form wasn't filled in: ${reason}`);
    }
    const { review } = parsed.data;
    return setForm(db, current.targetId, { state: "review", review, note: null }, `Form filled in at ${review.host}. ${review.todo.length ? "It needs you to finish it" : "Waiting for you to approve it"}`);
  }
  const parsed = submitFormResult.safeParse(result);
  if (!parsed.success) return null;
  switch (parsed.data.outcome) {
    case "submitted":
      return recordSubmitted(db, current.userId, current.targetId, parsed.data.proof);
    case "not_sent":
      return setForm(db, current.targetId, { state: "review", review: parsed.data.review, note: parsed.data.reason }, `Not sent: ${parsed.data.reason}`);
    case "unconfirmed":
      return setForm(db, current.targetId, { state: "unconfirmed", note: parsed.data.note }, "Sent, but their site never confirmed it");
  }
}

export const INTERRUPTED: FormState = {
  state: "unconfirmed",
  note: "Your laptop stopped while the application was being sent, so it may or may not have gone through. Look for an email from them before trying again.",
};
