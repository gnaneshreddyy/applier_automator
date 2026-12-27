import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/server/db/client.ts";
import { createCode } from "../src/server/services/codes.ts";
import { listOpenQuestions } from "../src/server/services/questions.ts";
import { listTargets } from "../src/server/services/targets.ts";
import { handleUpdate } from "../src/server/telegram/handle-update.ts";
import { listContacts, markMessage } from "../src/server/services/outreach.ts";
import { notify, remind } from "../src/server/telegram/notify.ts";
import { addUser, addWorker, claimAndReport, completeResearch, FakeTelegram, testDb } from "./helpers.ts";

let db: Db;
let tg: FakeTelegram;
let updateId = 1;
let chatId = 100;

beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => {
  tg = new FakeTelegram();
  chatId++;
});

const text = (body: string, extra: { replyTo?: number; type?: string; updateId?: number } = {}) =>
  handleUpdate(db, tg, {
    update_id: extra.updateId ?? updateId++,
    message: {
      message_id: updateId,
      chat: { id: chatId, type: extra.type ?? "private" },
      text: body,
      ...(extra.replyTo && { reply_to_message: { message_id: extra.replyTo } }),
    },
  });
const tap = (data: string, messageId = 1) =>
  handleUpdate(db, tg, {
    update_id: updateId++,
    callback_query: { id: "tap", data, message: { message_id: messageId, chat: { id: chatId, type: "private" } } },
  });

async function linkedUser() {
  const userId = await addUser(db);
  await text(`/start ${await createCode(db, userId, "link_telegram")}`);
  expect(tg.last!.html).toContain("Connected. Hi Asha.");
  return userId;
}

describe("telegram", () => {
  it("does nothing for a stranger", async () => {
    await text("Stripe");
    expect(tg.last!.html).toContain("isn't connected yet");
    await text("/start WRONG-CODE-HERE");
    expect(tg.last!.html).toContain("expired");
  });

  it("adds a company and says why it has not started", async () => {
    const userId = await linkedUser();
    await text("Stripe - backend intern");
    expect(tg.last!.html).toBe(
      "Added <b>Stripe</b> (backend intern). The worker on your laptop isn't set up yet. Start it from Settings on the website, and I'll begin.",
    );
    await addWorker(db, userId);
    await text("Linear");
    expect(tg.last!.html).toBe("Added <b>Linear</b>. Looking now.");
    await text("stripe");
    expect(tg.last!.html).toContain("already on your list");
    expect(await listTargets(db, userId)).toHaveLength(2);
  });

  it("handles a redelivered update once", async () => {
    const userId = await linkedUser();
    await text("Stripe", { updateId: 9_000_001 });
    const before = tg.sent.length;
    await text("Stripe", { updateId: 9_000_001 });
    expect(tg.sent).toHaveLength(before);
    expect(await listTargets(db, userId)).toHaveLength(1);
  });

  it("ignores groups", async () => {
    const userId = await linkedUser();
    const before = tg.sent.length;
    await text("Stripe", { type: "group" });
    expect(tg.sent).toHaveLength(before);
    expect(await listTargets(db, userId)).toEqual([]);
  });

  it("escapes names, so a company cannot inject markup", async () => {
    await linkedUser();
    await text("<a href='x'>Evil</a>");
    expect(tg.last!.html).toContain("&lt;a href='x'&gt;");
  });

  it("asks with buttons, accepts one tap, and refuses the second", async () => {
    const userId = await linkedUser();
    const worker = await addWorker(db, userId);
    await text("Mercury");
    const report = await claimAndReport(db, worker, {
      status: "needs_input",
      questions: [{ prompt: "Which Mercury?", options: ["The bank", "The insurer"] }],
    });
    await notify(db, tg, report!.notices);
    const asked = tg.last!;
    expect(asked.buttons!.flat().map((b) => b.text)).toEqual(["The bank", "The insurer"]);
    for (const button of asked.buttons!.flat()) expect(button.callback_data!.length).toBeLessThanOrEqual(64);

    await tap(asked.buttons![1]![0]!.callback_data!, asked.id);
    expect(tg.settled.at(-1)).toEqual({ messageId: asked.id, html: "Which Mercury?\n\n<b>The insurer</b>" });
    await tap(asked.buttons![0]![0]!.callback_data!, asked.id);
    expect(tg.taps.at(-1)).toBe("Already answered.");
    expect(await listOpenQuestions(db, userId)).toEqual([]);
  });

  it("takes a typed reply as the answer, not as a new company", async () => {
    const userId = await linkedUser();
    const worker = await addWorker(db, userId);
    await text("Mercury");
    const report = await claimAndReport(db, worker, {
      status: "needs_input",
      questions: [{ prompt: "Which Mercury?", options: [] }],
    });
    await notify(db, tg, report!.notices);
    await text("the one in San Francisco", { replyTo: tg.last!.id });
    expect(await listOpenQuestions(db, userId)).toEqual([]);
    expect(await listTargets(db, userId)).toHaveLength(1);
  });

  it("marks a company applied from the result message", async () => {
    const userId = await linkedUser();
    const worker = await addWorker(db, userId);
    await text("Stripe");
    const report = await completeResearch(db, worker);
    await notify(db, tg, report!.notices);
    expect(tg.last!.html).toContain('<a href="https://stripe.com/jobs/1">Backend Intern</a> (strong fit)');
    expect(tg.last!.html).toContain("Sam Lee, Engineering Manager");
    const button = tg.last!.buttons!.flat().find((b) => b.text === "I applied")!;
    await tap(button.callback_data!, tg.last!.id);
    expect((await listTargets(db, userId))[0]!.status).toBe("applied");
  });

  it("does not let one person's button act on another's company", async () => {
    const owner = await linkedUser();
    await text("Stripe");
    const [theirs] = await listTargets(db, owner);
    chatId++;
    await linkedUser();
    await tap(`applied:${theirs!.id}`);
    expect(tg.taps.at(-1)).toBe("That company is no longer on your list.");
    expect((await listTargets(db, owner))[0]!.status).toBe("queued");
  });

  it("keeps going when Telegram is down", async () => {
    const userId = await linkedUser();
    const worker = await addWorker(db, userId);
    await text("Stripe");
    const report = await completeResearch(db, worker);
    tg.send = () => Promise.reject(new Error("down"));
    await expect(notify(db, tg, report!.notices)).resolves.toBeUndefined();
  });

  it("stops after /disconnect", async () => {
    await linkedUser();
    await text("/disconnect");
    await text("Stripe");
    expect(tg.last!.html).toContain("isn't connected yet");
  });

  it("sends the messages to copy, and says what to write once someone accepts", async () => {
    const userId = await linkedUser();
    const worker = await addWorker(db, userId);
    await text("Stripe");
    const { notices } = (await completeResearch(db, worker))!;
    await notify(db, tg, notices);
    const [t] = await listTargets(db, userId);
    await tap(`drafts:${t!.id}`);
    expect(tg.sent.at(-2)!.html).toContain("sam.lee@stripe.com");
    expect(tg.sent.at(-2)!.html).toContain("not confirmed");
    const buttons = tg.last!.buttons!.flat().map((b) => b.callback_data!);
    await tap(buttons.find((b) => b.startsWith("sent:"))!);
    expect(tg.settled.at(-1)!.html).toContain("Sent to <b>Sam Lee</b>");
    await tap(buttons.find((b) => b.startsWith("accepted:"))!);
    expect(tg.last!.html).toContain("A linkedin_open for them.");
  });

  it("reminds once when a follow-up comes due", async () => {
    const userId = await linkedUser();
    const worker = await addWorker(db, userId);
    await text("Stripe");
    await completeResearch(db, worker);
    const [c] = await listContacts(db, userId);
    await markMessage(db, userId, c!.messages.find((m) => m.kind === "email")!.id, true);
    const inDays = (days: number, hour: number) => {
      const date = new Date();
      date.setDate(date.getDate() + days);
      date.setHours(hour, 0, 0, 0);
      return date;
    };
    const before = tg.sent.length;
    await remind(db, tg, userId, inDays(0, 23));
    expect(tg.sent).toHaveLength(before);
    await remind(db, tg, userId, inDays(7, 8));
    expect(tg.sent).toHaveLength(before);
    await remind(db, tg, userId, inDays(7, 10));
    expect(tg.last!.html).toContain("A email_followup for them.");
    await remind(db, tg, userId, inDays(7, 12));
    expect(tg.sent).toHaveLength(before + 1);
  });
});
