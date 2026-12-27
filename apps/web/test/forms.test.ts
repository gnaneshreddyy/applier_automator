import type { FillFormPayload, FormReview, JobReport, SubmitFormPayload } from "@applier/shared";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { reviewKey } from "../src/review-key.ts";
import type { Db } from "../src/server/db/client.ts";
import { job, target, telegramLink } from "../src/server/db/schema.ts";
import { editApplication } from "../src/server/services/application.ts";
import { approveForm, fillForm, recordSubmitted } from "../src/server/services/forms.ts";
import { claimJob, finishJob, type WorkerIdentity } from "../src/server/services/jobs.ts";
import { listSavedAnswers, saveProfile } from "../src/server/services/profile.ts";
import { answerQuestion, listOpenQuestions } from "../src/server/services/questions.ts";
import { createTarget, getTarget, notApplied, setTargetStatus } from "../src/server/services/targets.ts";
import { handleUpdate } from "../src/server/telegram/handle-update.ts";
import { notify } from "../src/server/telegram/notify.ts";
import { addUser, addWorker, claimAndReport, FakeTelegram, found, researched, testDb, writeMessages, written } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

const review: FormReview = {
  host: "stripe.com",
  fields: [{ label: "Email", value: "asha@example.test", by: "profile" }, { label: "Why us?", value: "Idempotency <keys>", by: "written" }],
  blank: ["Gender"],
  agrees: ["I agree to the privacy policy"],
  todo: [],
};
const done = (result: unknown): JobReport => ({ status: "done", result });
const filled = (more: Partial<FormReview> = {}) => done({ outcome: "filled", review: { ...review, ...more } });

/** A company whose resume is written, so its form is next. */
async function company() {
  const userId = await addUser(db);
  const worker = await addWorker(db, userId);
  await saveProfile(db, userId, { fullName: "Asha Rao", contactEmail: "asha@example.test", phone: "+91 98765 43210", about: "Built a payments consumer in Java." });
  const id = (await createTarget(db, userId, "stripe", "web"))!.target.id;
  await claimAndReport(db, worker, done(found));
  await claimAndReport(db, worker, done(researched));
  await claimAndReport(db, worker, done(written));
  await writeMessages(db, worker);
  const load = async () => (await getTarget(db, userId, id))!;
  return { userId, worker, id, load };
}
async function report(worker: WorkerIdentity, answer: JobReport) {
  const { job: taken } = await claimJob(db, worker, "forms");
  if (!taken) throw new Error("no form to work on");
  return { job: taken, outcome: await finishJob(db, worker, taken.id, taken.leaseId, answer) };
}

describe("the company's own form", () => {
  it("is filled in by itself, sent only when approved, and then marked as applied", async () => {
    const { userId, worker, id, load } = await company();
    expect((await claimJob(db, worker)).job).toBeNull();
    const first = await report(worker, filled());
    const payload = first.job.payload as FillFormPayload;
    expect(payload).toMatchObject({ url: "https://stripe.com/jobs/1", trustedHost: null, contact: { email: "asha@example.test" }, companyUrls: ["https://stripe.com", "https://stripe.com/jobs"] });
    expect(Buffer.from(payload.resume.base64, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    // What Claude is given has no contact details in it.
    expect(JSON.stringify([payload.person, payload.research])).not.toMatch(/asha@example|98765/);
    expect(first.outcome!.notices).toMatchObject([{ kind: "form", target: { status: "ready", form: { state: "review" } } }]);
    expect((await load()).steps[0]!.text).toBe("Check and approve your application for Backend Intern");
    expect((await claimJob(db, worker, "forms")).job).toBeNull();

    expect(await approveForm(db, userId, id, "an older one")).toBe(false);
    expect(await approveForm(db, userId, id, reviewKey(review))).toBe(true);
    expect(await approveForm(db, userId, id, reviewKey(review))).toBe(false);
    const sent = await report(worker, done({ outcome: "submitted", proof: "Thank you for applying" }));
    expect(sent.job.payload as SubmitFormPayload).toMatchObject({ approved: review.fields, agrees: review.agrees, trustedHost: "stripe.com" });
    expect(await load()).toMatchObject({ status: "applied", form: { state: "submitted", proof: "Thank you for applying" } });

    // Once it is in, nothing sends it again.
    expect(await fillForm(db, userId, id, null)).toBe(false);
    expect(await notApplied(db, userId, id)).toBe(false);
    expect(await recordSubmitted(db, userId, id, "again")).toBeNull();
  });

  it("never tries again after being cut off while sending", async () => {
    const { userId, worker, id, load } = await company();
    await report(worker, filled());
    await approveForm(db, userId, id, reviewKey(review));
    expect((await claimJob(db, worker, "forms")).job?.type).toBe("submit_form");
    await db.update(job).set({ leaseUntil: new Date(0) }).where(eq(job.targetId, id));
    const next = await claimJob(db, worker, "forms");
    expect(next.job).toBeNull();
    expect(next.notices).toMatchObject([{ kind: "form", target: { form: { state: "unconfirmed" } } }]);
    expect((await load()).status).toBe("ready");
  });

  it("asks, keeps the answer for the next form, and carries on without disturbing the rest", async () => {
    const { userId, worker, load } = await company();
    await report(worker, { status: "needs_input", questions: [{ prompt: "Gender\nChoices: many", options: [] }] });
    expect(await load()).toMatchObject({ status: "ready", form: { state: "asking" } });
    const [asked] = await listOpenQuestions(db, userId);
    await answerQuestion(db, userId, asked!.question.id, "Female");
    expect(await listSavedAnswers(db, userId)).toMatchObject([{ question: "Gender", answer: "Female" }]);
    expect((await load()).status).toBe("ready");
    const again = await report(worker, filled());
    expect((again.job.payload as FillFormPayload).answers).toEqual([{ question: "Gender\nChoices: many", answer: "Female" }]);
  });

  it("cannot be approved while it needs the person, who can send it themselves", async () => {
    const { userId, worker, id, load } = await company();
    const todo = ["Complete the check that shows you're a person"];
    await report(worker, filled({ todo }));
    expect(await approveForm(db, userId, id, reviewKey({ ...review, todo }))).toBe(false);
    expect((await load()).steps[0]!.text).toContain("on your laptop");
    expect(await recordSubmitted(db, await addUser(db), id, "not theirs")).toBeNull();
    expect(await recordSubmitted(db, userId, id, "Application submitted")).toMatchObject({ status: "applied" });
  });

  it("goes to an unknown site only after the person says so", async () => {
    const { userId, worker, id } = await company();
    await report(worker, done({ outcome: "stopped", reason: "Unknown site", unknownHost: "jobs.elsewhere.test" }));
    await fillForm(db, userId, id, "evil.test");
    expect((await report(worker, done({ outcome: "stopped", reason: "Unknown site", unknownHost: "jobs.elsewhere.test" }))).job.payload).toMatchObject({ trustedHost: null });
    await fillForm(db, userId, id, "jobs.elsewhere.test");
    expect((await report(worker, filled())).job.payload).toMatchObject({ trustedHost: "jobs.elsewhere.test" });
  });

  it("is filled in again after an edit, and let go when applied by hand", async () => {
    const { userId, worker, id, load } = await company();
    await report(worker, filled());
    await editApplication(db, userId, id, { part: "cover" }, "My own words.");
    expect((await load()).form).toBeNull();
    await fillForm(db, userId, id, null);
    await setTargetStatus(db, userId, id, "applied");
    expect((await claimJob(db, worker, "forms")).job).toBeNull();
    expect(await notApplied(db, userId, id)).toBe(true);
    expect((await load()).steps[0]!.text).toBe("Apply for Backend Intern");
  });

  it("can be approved from Telegram, but only the version that was shown", async () => {
    const { userId, worker, id, load } = await company();
    await db.insert(telegramLink).values({ userId, chatId: 77 });
    const tg = new FakeTelegram();
    await notify(db, tg, (await report(worker, filled())).outcome!.notices);
    const old = tg.last!;
    expect(old.html).toContain("Idempotency &lt;keys&gt;");
    expect(old.html).toContain("I agree to the privacy policy");
    const button = (m: typeof old) => m.buttons!.flat().find((b) => b.text === "Approve and send") as { callback_data: string };
    expect(button(old).callback_data.length).toBeLessThanOrEqual(64);
    await fillForm(db, userId, id, null);
    await notify(db, tg, (await report(worker, filled({ fields: [{ label: "Email", value: "new@example.test", by: "you" }] }))).outcome!.notices);
    let n = 9000;
    const tap = (m: typeof old) => handleUpdate(db, tg, { update_id: n++, callback_query: { id: "t", data: button(m).callback_data, message: { message_id: m.id, chat: { id: 77, type: "private" } } } });
    await tap(old);
    expect((await load()).live).toEqual([]);
    await tap(tg.last!);
    expect((await load()).live).toMatchObject([{ type: "submit_form" }]);
    expect(tg.taps).toEqual([expect.stringContaining("changed since"), "Sending it"]);
    expect(await db.select({ s: target.status }).from(target).where(eq(target.id, id))).toEqual([{ s: "ready" }]);
  });
});
