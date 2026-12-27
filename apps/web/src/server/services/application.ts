import { applicationDraft, type ApplicationResult } from "@applier/shared";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { savedAnswer, target } from "../db/schema.ts";
import { renderResume } from "../resume/render-pdf.ts";
import { getProfile } from "./profile.ts";

const own = (userId: string, targetId: string) => and(eq(target.id, targetId), eq(target.userId, userId));

/** The tailored resume as a PDF, named the way a person names theirs. */
export async function resumePdf(db: Db, userId: string, targetId: string) {
  const [[found], p] = await Promise.all([db.select({ application: target.application }).from(target).where(own(userId, targetId)), getProfile(db, userId)]);
  if (!found?.application) return null;
  const name = p.fullName ?? "Resume";
  const short = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
  const contact = [
    p.contactEmail && { text: p.contactEmail, link: `mailto:${p.contactEmail}` },
    p.phone && { text: p.phone, link: `tel:${p.phone.replace(/[^\d+]/g, "")}` },
    p.location && { text: p.location },
    ...[p.linkedinUrl, p.githubUrl, p.websiteUrl].map((url) => url && { text: short(url), link: url }),
  ].filter((item) => item !== null && item !== undefined && item !== "");
  const { bytes, pages } = await renderResume({ name, contact }, found.application.resume);
  return { bytes, pages, filename: `${name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")}-Resume.pdf` };
}

export type ApplicationPart = { part: "cover" } | { part: "answer"; index: number } | { part: "bullet"; section: number; entry: number; bullet: number };

/** Saves the person's own wording of one part. An answer is also kept for the next form that asks the same. */
export async function editApplication(db: Db, userId: string, targetId: string, where: ApplicationPart, text: string) {
  return db.transaction(async (tx) => {
    const [found] = await tx.select({ application: target.application, form: target.form }).from(target).where(own(userId, targetId)).for("update");
    if (!found?.application) return false;
    const next: ApplicationResult = structuredClone(found.application);
    if (where.part === "cover") next.coverNote = text;
    else if (where.part === "bullet") {
      const bullet = next.resume.sections[where.section]?.entries[where.entry]?.bullets[where.bullet];
      if (!bullet) return false;
      bullet.text = text;
    } else {
      const answer = next.answers[where.index];
      if (!answer) return false;
      const wasMissing = !answer.answer;
      answer.answer = text;
      if (wasMissing) await tx.insert(savedAnswer).values({ userId, question: answer.question.slice(0, 500), answer: text });
    }
    if (!applicationDraft.safeParse(next).success) return false;
    await tx.update(target)
      // A form filled in with the old wording would send the old wording.
      .set({ application: next, ...(found.form?.state === "review" && { form: null }) })
      .where(own(userId, targetId));
    return true;
  });
}

