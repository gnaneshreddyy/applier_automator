import { isForm } from "./forms.ts";
import { and, asc, count, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { job, question, savedAnswer, target } from "../db/schema.ts";
import { addEvent } from "./targets.ts";

export async function listOpenQuestions(db: Db, userId: string) {
  return db
    .select({ question, companyName: target.companyName })
    .from(question)
    .innerJoin(target, eq(target.id, question.targetId))
    .where(and(eq(question.userId, userId), eq(question.status, "open")))
    .orderBy(asc(question.createdAt));
}

export async function countOpenQuestions(db: Db, userId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(question)
    .where(and(eq(question.userId, userId), eq(question.status, "open")));
  return row?.n ?? 0;
}

/**
 * Saves an answer, and restarts the job once nothing it asked is still open.
 * Returns null if the question was already answered or withdrawn, for example from the other device.
 */
export async function answerQuestion(db: Db, userId: string, questionId: string, answer: string) {
  const text = answer.trim().slice(0, 4000);
  if (!text) return null;
  return db.transaction(async (tx) => {
    const [answered] = await tx
      .update(question)
      .set({ status: "answered", answer: text, answeredAt: new Date() })
      .where(and(eq(question.id, questionId), eq(question.userId, userId), eq(question.status, "open")))
      .returning();
    if (!answered) return null;

    // Locking the job makes two answers arriving together take turns, so exactly one sees "none left".
    const [parked] = await tx.select().from(job).where(eq(job.id, answered.jobId)).for("update");
    const all = await tx
      .select()
      .from(question)
      .where(eq(question.jobId, answered.jobId))
      .orderBy(asc(question.createdAt));
    const remaining = all.filter((q) => q.status === "open").length;
    await addEvent(tx, answered.targetId, `You answered: ${text.slice(0, 200)}`);

    // Forms keep asking the same things, so the answer is kept for the next one.
    if (parked && isForm(parked.type)) {
      const asked = answered.prompt.split("\n")[0]!.slice(0, 500);
      await tx.delete(savedAnswer).where(and(eq(savedAnswer.userId, userId), eq(savedAnswer.question, asked)));
      await tx.insert(savedAnswer).values({ userId, question: asked, answer: text });
    }

    if (parked?.status === "waiting" && remaining === 0) {
      const answers = all
        .filter((q) => q.status === "answered")
        .map((q) => ({ question: q.prompt, answer: q.answer ?? "" }));
      await tx
        .update(job)
        .set({ status: "queued", runAfter: new Date(), payload: { ...parked.payload, answers } })
        .where(eq(job.id, parked.id));
      await tx.update(target).set(isForm(parked.type) ? { form: null } : { status: "queued" }).where(eq(target.id, answered.targetId));
    }
    return { question: answered, remaining };
  });
}

export async function findQuestionByTelegramMessage(db: Db, userId: string, messageId: number) {
  const [found] = await db
    .select()
    .from(question)
    .where(and(eq(question.userId, userId), eq(question.telegramMessageId, messageId)));
  return found ?? null;
}

export async function getOwnQuestion(db: Db, userId: string, questionId: string) {
  const [found] = await db
    .select()
    .from(question)
    .where(and(eq(question.id, questionId), eq(question.userId, userId)));
  return found ?? null;
}

export async function rememberTelegramMessage(db: Db, questionId: string, messageId: number) {
  await db.update(question).set({ telegramMessageId: messageId }).where(eq(question.id, questionId));
}
