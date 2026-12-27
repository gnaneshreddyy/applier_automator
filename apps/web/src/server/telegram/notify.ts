import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { telegramLink } from "../db/schema.ts";
import { isDue, nextSteps } from "../../next-steps.ts";
import { target } from "../db/schema.ts";
import { resumePdf } from "../services/application.ts";
import { listContacts } from "../services/outreach.ts";
import type { Notice, Question } from "../services/jobs.ts";
import { rememberTelegramMessage } from "../services/questions.ts";
import { getTarget, type Target } from "../services/targets.ts";
import type { WorkerState } from "../services/workers.ts";
import type { TelegramApi } from "./api.ts";
import { draftsFor, formMessage, questionMessage, targetMessage, targetName } from "./messages.ts";

export type FleetSummary = WorkerState | "none";

export async function chatFor(db: Db, userId: string) {
  const [link] = await db.select().from(telegramLink).where(eq(telegramLink.userId, userId));
  return link ?? null;
}

/**
 * Tells the person on Telegram, if they linked it. Never throws: the change is already saved and visible
 * on the website, so a Telegram outage must not turn into a failed job.
 */
export async function notify(db: Db, tg: TelegramApi | null, notices: Notice[]) {
  if (!tg) return;
  for (const notice of notices) {
    try {
      const link = await chatFor(db, notice.target.userId);
      if (!link) continue;
      if (notice.kind === "form") {
        const message = formMessage(notice.target);
        if (message) await tg.send(link.chatId, message);
      } else if (notice.kind === "target") {
        await tg.send(link.chatId, targetMessage(notice.target));
        const { id, userId, status, companyName } = notice.target;
        const file = status === "ready" ? await resumePdf(db, userId, id) : null;
        if (file) await tg.sendFile(link.chatId, { ...file, caption: `Your resume for ${companyName}` });
      } else for (const q of notice.questions) await sendQuestion(db, tg, link.chatId, notice.target, q);
    } catch (error) {
      console.error("Telegram notification failed:", (error as Error).message);
    }
  }
}

export async function sendQuestion(
  db: Db,
  tg: TelegramApi,
  chatId: number,
  about: Pick<Target, "companyName" | "roleHint">,
  q: Question,
) {
  const messageId = await tg.send(chatId, questionMessage(about, q));
  await rememberTelegramMessage(db, q.id, messageId);
}

/** Sends what can go out now for one company. Returns how many there were. */
export async function sendDrafts(db: Db, tg: TelegramApi, chatId: number, userId: string, targetId: string) {
  const t = await getTarget(db, userId, targetId);
  if (!t) return 0;
  const drafts = t.contacts.slice(0, 5).flatMap((c) => draftsFor(t, c));
  for (const draft of drafts) await tg.send(chatId, draft);
  return drafts.length;
}

const REMIND_FROM_HOUR = 9;
const LOOK_EVERY_MS = 15 * 60_000;
const lastLook = new Map<string, number>();

/**
 * Once a day at most, brings up the follow-ups that have come due, with the text ready to send. Runs when the
 * worker checks in, so it needs no scheduler of its own.
 */
export async function remind(db: Db, tg: TelegramApi | null, userId: string, now = new Date()) {
  if (!tg || now.getHours() < REMIND_FROM_HOUR || now.getTime() - (lastLook.get(userId) ?? 0) < LOOK_EVERY_MS) return;
  lastLook.set(userId, now.getTime());
  try {
    const link = await chatFor(db, userId);
    if (!link || (link.remindedAt && link.remindedAt.toDateString() === now.toDateString())) return;
    const [targets, contacts] = await Promise.all([db.select().from(target).where(eq(target.userId, userId)), listContacts(db, userId)]);
    const due = targets.flatMap((t) =>
      nextSteps(t, contacts.filter((c) => c.targetId === t.id), now)
        .filter((step) => step.due && isDue(step, now))
        .map((step) => ({ t, contact: contacts.find((c) => c.id === step.contactId)! })),
    );
    if (!due.length) return;
    // Marked first: a missed reminder is on the dashboard anyway, a repeated one every few minutes is a nuisance.
    await db.update(telegramLink).set({ remindedAt: now }).where(eq(telegramLink.userId, userId));
    for (const { t, contact } of due.slice(0, 8)) {
      const [draft] = draftsFor(t, contact, true);
      if (draft) await tg.send(link.chatId, { ...draft, html: `Time to follow up at ${targetName(t)}\n\n${draft.html}` });
    }
  } catch (error) {
    console.error("Reminder failed:", (error as Error).message);
  }
}
