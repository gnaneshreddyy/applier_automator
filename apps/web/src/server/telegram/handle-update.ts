import { eq, or } from "drizzle-orm";
import { z } from "zod";
import { isOpenStatus, statusLabel } from "../../status.ts";
import type { Db } from "../db/client.ts";
import { telegramLink, telegramUpdate, user } from "../db/schema.ts";
import { consumeCode } from "../services/codes.ts";
import {
  answerQuestion,
  findQuestionByTelegramMessage,
  getOwnQuestion,
  listOpenQuestions,
} from "../services/questions.ts";
import { approveForm, fillForm } from "../services/forms.ts";
import { listContacts, markContact, markMessage } from "../services/outreach.ts";
import { createTarget, getTarget, listTargets, rerunTarget, setTargetStatus } from "../services/targets.ts";
import { fleetState } from "../services/workers.ts";
import { escapeHtml, type TelegramApi } from "./api.ts";
import { addedMessage, answeredMessage, draftsFor, HELP, targetName } from "./messages.ts";
import { sendDrafts, sendQuestion } from "./notify.ts";

const chat = z.object({ id: z.number(), type: z.string(), username: z.string().optional() });

export const telegramUpdateSchema = z.object({
  update_id: z.number(),
  message: z
    .object({
      message_id: z.number(),
      chat,
      text: z.string().optional(),
      reply_to_message: z.object({ message_id: z.number() }).optional(),
    })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      data: z.string().optional(),
      message: z.object({ message_id: z.number(), chat }).optional(),
    })
    .optional(),
});
export type TelegramUpdate = z.output<typeof telegramUpdateSchema>;

const uuid = z.uuid();

export async function handleUpdate(db: Db, tg: TelegramApi, update: TelegramUpdate) {
  const isFirstDelivery = await db
    .insert(telegramUpdate)
    .values({ updateId: update.update_id })
    .onConflictDoNothing()
    .returning();
  if (!isFirstDelivery.length) return;

  if (update.callback_query) return handleTap(db, tg, update.callback_query);
  if (update.message) return handleMessage(db, tg, update.message);
}

async function handleMessage(db: Db, tg: TelegramApi, message: NonNullable<TelegramUpdate["message"]>) {
  const chatId = message.chat.id;
  // In a group, everyone there could add companies and read answers.
  if (message.chat.type !== "private") return;
  const say = (html: string) => tg.send(chatId, { html });

  const text = message.text?.trim();
  const start = text?.match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/);
  if (start?.[1]) return say(await link(db, start[1], message.chat));

  const userId = await linkedUser(db, chatId);
  if (!userId) return say("This chat isn't connected yet. Open Settings on your Applier website and tap Connect Telegram.");
  if (!text) return say("I can only read text for now. Send me a company name.");
  if (start || text.startsWith("/help")) return say(HELP);

  if (text.startsWith("/disconnect")) {
    await db.delete(telegramLink).where(eq(telegramLink.chatId, chatId));
    return say("Disconnected. You can connect again from Settings on the website.");
  }
  if (text.startsWith("/status")) return say(await statusSummary(db, userId));
  if (text.startsWith("/questions")) {
    const open = await listOpenQuestions(db, userId);
    if (!open.length) return say("Nothing is waiting on you.");
    for (const q of open) await sendQuestion(db, tg, chatId, { companyName: q.companyName, roleHint: null }, q.question);
    return;
  }
  if (text.startsWith("/")) return say(HELP);

  if (message.reply_to_message) {
    const asked = await findQuestionByTelegramMessage(db, userId, message.reply_to_message.message_id);
    if (asked) {
      const saved = await answerQuestion(db, userId, asked.id, text);
      if (!saved) return say("That question was already answered.");
      await tg.settle(chatId, message.reply_to_message.message_id, answeredMessage(asked, text));
      return say(afterAnswer(saved.remaining));
    }
  }

  const added = await createTarget(db, userId, text, "telegram");
  if (!added) return say("I couldn't find a company name in that. Try just the name, like <code>Stripe</code>.");
  await tg.send(chatId, addedMessage(added.target, added.isNew, (await fleetState(db, userId)) ?? "none"));
}

async function handleTap(db: Db, tg: TelegramApi, tap: NonNullable<TelegramUpdate["callback_query"]>) {
  const userId = tap.message && (await linkedUser(db, tap.message.chat.id));
  const [action, id, index] = tap.data?.split(":") ?? [];
  if (!userId || !tap.message || !uuid.safeParse(id).success) return tg.acknowledgeTap(tap.id, "This button no longer works.");
  const chatId = tap.message.chat.id;

  switch (action) {
    case "answer": {
      const asked = await getOwnQuestion(db, userId, id!);
      const answer = asked?.options[Number(index)];
      const saved = asked && answer ? await answerQuestion(db, userId, asked.id, answer) : null;
      if (!saved) return tg.acknowledgeTap(tap.id, "Already answered.");
      await tg.acknowledgeTap(tap.id, afterAnswer(saved.remaining));
      return tg.settle(chatId, tap.message.message_id, answeredMessage(asked!, answer!));
    }
    case "applied": {
      const updated = await setTargetStatus(db, userId, id!, "applied");
      if (!updated) return tg.acknowledgeTap(tap.id, "That company is no longer on your list.");
      await tg.acknowledgeTap(tap.id, "Marked as applied");
      return tg.settle(chatId, tap.message.message_id, `${targetName(updated)}: applied.`);
    }
    case "send": {
      const approved = await approveForm(db, userId, id!, index ?? "");
      await tg.acknowledgeTap(tap.id, approved ? "Sending it" : "That one changed since. Look at the latest message or the website.");
      return;
    }
    case "fill": {
      const started = await fillForm(db, userId, id!, null);
      return tg.acknowledgeTap(tap.id, started ? "On it" : "That one can't be filled in now.");
    }
    case "drafts": {
      const count = await sendDrafts(db, tg, chatId, userId, id!);
      return tg.acknowledgeTap(tap.id, count ? undefined : "Nothing left to send there.");
    }
    case "sent": {
      const marked = await markMessage(db, userId, id!, true);
      await tg.acknowledgeTap(tap.id, marked ? "Marked as sent" : "Already marked.");
      if (marked) await tg.settle(chatId, tap.message.message_id, `Sent to <b>${escapeHtml(marked.contact.name)}</b>\n\n${escapeHtml(marked.message.body)}`);
      return;
    }
    case "accepted": {
      const contact = await markContact(db, userId, id!, "accepted", true);
      if (!contact) return tg.acknowledgeTap(tap.id, "That person is no longer on your list.");
      await tg.acknowledgeTap(tap.id, "Here's what to say next");
      const [t, contacts] = await Promise.all([getTarget(db, userId, contact.targetId), listContacts(db, userId, contact.targetId)]);
      const [next] = draftsFor(t!, contacts.find((c) => c.id === contact.id)!);
      if (next) await tg.send(chatId, next);
      return;
    }
    case "retry":
    case "research": {
      const restarted = await rerunTarget(db, userId, id!, action === "retry" ? "lookup" : "research");
      return tg.acknowledgeTap(tap.id, restarted ? "On it" : "Already being worked on.");
    }
    default:
      return tg.acknowledgeTap(tap.id, "This button no longer works.");
  }
}

const afterAnswer = (remaining: number) =>
  remaining ? `Got it. ${remaining} more to answer.` : "Got it. Carrying on.";

async function linkedUser(db: Db, chatId: number) {
  const [found] = await db.select().from(telegramLink).where(eq(telegramLink.chatId, chatId));
  return found?.userId ?? null;
}

async function link(db: Db, code: string, from: z.output<typeof chat>) {
  const name = await db.transaction(async (tx) => {
    const userId = await consumeCode(tx, "link_telegram", code);
    if (!userId) return null;
    // One chat per person and one person per chat, whichever was linked before.
    await tx.delete(telegramLink).where(or(eq(telegramLink.chatId, from.id), eq(telegramLink.userId, userId)));
    await tx.insert(telegramLink).values({ userId, chatId: from.id, username: from.username ?? null });
    const [owner] = await tx.select({ name: user.name }).from(user).where(eq(user.id, userId));
    return owner!.name;
  });
  if (!name) return "That link has expired. Tap Connect Telegram in Settings to get a new one.";
  return `Connected. Hi ${escapeHtml(name)}.\n\n${HELP}`;
}

async function statusSummary(db: Db, userId: string) {
  const open = (await listTargets(db, userId)).filter((t) => isOpenStatus(t.status));
  if (!open.length) return "Nothing in progress. Send me a company name.";
  const shown = open.slice(0, 30).map((t) => `${targetName(t)}: ${statusLabel[t.status].toLowerCase()}`);
  if (open.length > shown.length) shown.push(`and ${open.length - shown.length} more on the website`);
  return shown.join("\n");
}
