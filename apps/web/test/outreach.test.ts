import type { WriteApplicationPayload, WriteOutreachPayload } from "@applier/shared";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { followUpDate, nextSteps } from "../src/next-steps.ts";
import type { Db } from "../src/server/db/client.ts";
import { readPdf } from "../src/server/resume/read-pdf.ts";
import { renderResume } from "../src/server/resume/render-pdf.ts";
import { editApplication, resumePdf } from "../src/server/services/application.ts";
import { claimJob, finishJob } from "../src/server/services/jobs.ts";
import { addContact, editMessage, listContacts, markContact, markMessage, ownEdits, setContactEmail, writeTo } from "../src/server/services/outreach.ts";
import { listSavedAnswers, saveProfile, saveResume } from "../src/server/services/profile.ts";
import { createTarget, getTarget, rerunTarget, rewriteFor, setTargetStatus } from "../src/server/services/targets.ts";
import { addUser, addWorker, claimAndReport, completeResearch, found, researched, testDb, writeMessages, written } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

const resume = new Uint8Array(readFileSync(new URL("./fixtures/java-single-column.pdf", import.meta.url)));

async function person({ withResume = true } = {}) {
  const userId = await addUser(db);
  const worker = await addWorker(db, userId);
  if (withResume) await saveResume(db, userId, "cv.pdf", resume);
  await saveProfile(db, userId, { fullName: "Asha Rao", contactEmail: "asha@example.test", phone: "+91 99999 00000", linkedinUrl: "https://linkedin.com/in/asha" });
  const id = (await createTarget(db, userId, "Stripe", "web"))!.target.id;
  return { userId, worker, id };
}
const report = (worker: Awaited<ReturnType<typeof addWorker>>, result: unknown) => claimAndReport(db, worker, { status: "done", result });

describe("writing for a company", () => {
  it("tailors from the real resume, then writes to people, then says it is ready", async () => {
    const { userId, worker, id } = await person();
    await report(worker, found);
    await report(worker, researched);
    const { job } = await claimJob(db, worker);
    expect(job!.type).toBe("write_application");
    const payload = job!.payload as WriteApplicationPayload;
    expect(payload.role.title).toBe("Backend Intern");
    expect(payload.facts.length).toBeGreaterThan(8);
    expect(payload.facts.some((f) => f.text.startsWith("- "))).toBe(true);
    // The header is added here, so contact details have no reason to leave.
    expect(JSON.stringify(payload)).not.toMatch(/99999|asha@example/);

    expect((await finishJob(db, worker, job!.id, job!.leaseId, { status: "done", result: written }))!.notices).toEqual([]);
    expect((await writeMessages(db, worker))!.notices).toMatchObject([{ target: { status: "ready" } }]);
    expect((await claimJob(db, worker)).job).toBeNull();

    const t = await getTarget(db, userId, id);
    expect(t!.contacts).toMatchObject([{ name: "Sam Lee", email: "sam.lee@stripe.com", emailKind: "likely" }]);
    expect(t!.contacts[0]!.messages).toHaveLength(5);
    expect(t!.steps.map((s) => s.text)).toEqual(["Email Sam Lee", "Connect with Sam Lee on LinkedIn"]);
  });

  it("does not keep asking when nothing comes back for someone", async () => {
    const { worker } = await person({ withResume: false });
    await report(worker, found);
    await report(worker, researched);
    expect((await report(worker, { messages: [] }))!.notices).toMatchObject([{ target: { status: "ready" } }]);
    expect((await claimJob(db, worker)).job).toBeNull();
  });

  it("keeps the research and the messages when the resume step fails", async () => {
    const { userId, worker, id } = await person();
    await report(worker, found);
    await report(worker, researched);
    await claimAndReport(db, worker, { status: "failed", error: "No answer", retryable: false });
    await writeMessages(db, worker);
    expect(await getTarget(db, userId, id)).toMatchObject({ status: "ready", application: null });
  });

  it("never undoes what the person said, and never rewrites what they sent", async () => {
    const { userId, worker, id } = await person();
    await report(worker, found);
    await report(worker, researched);
    await report(worker, written);
    await writeMessages(db, worker);
    const [contact] = await listContacts(db, userId, id);
    const email = contact!.messages.find((m) => m.kind === "email")!;
    await markMessage(db, userId, email.id, true);
    await setTargetStatus(db, userId, id, "applied");

    expect(await rerunTarget(db, userId, id, "research")).toBe(true);
    await report(worker, { ...researched, people: [], roles: [{ ...researched.roles[0]!, url: "https://stripe.com/jobs/2", title: "Another" }] });
    expect((await claimJob(db, worker)).job).toBeNull();
    const t = await getTarget(db, userId, id);
    expect(t).toMatchObject({ status: "applied", role: { title: "Backend Intern" } });
    expect(t!.contacts).toHaveLength(1);
  });

  it("writes again for another role, but only one that was found", async () => {
    const { userId, worker, id } = await person();
    const other = { ...researched.roles[0]!, title: "Platform Intern", url: "https://stripe.com/jobs/9", fit: "possible" as const };
    await report(worker, found);
    await report(worker, { ...researched, roles: [...researched.roles, other] });
    await report(worker, written);
    await writeMessages(db, worker);
    expect(await rewriteFor(db, userId, id, "https://evil.test")).toBe(false);
    expect(await rewriteFor(db, userId, id, other.url)).toBe(true);
    expect(((await claimJob(db, worker)).job!.payload as WriteApplicationPayload).role.title).toBe("Platform Intern");
  });

  it("writes to someone the person adds, using what they know", async () => {
    const { userId, worker, id } = await person();
    const add = (name: string) => addContact(db, userId, id, { name, title: "Engineer", notes: "Same college", profileUrl: null });
    await add("Early Bird");
    await completeResearchWithResume(worker);
    await add("Mia Chen");
    const { job } = await claimJob(db, worker);
    expect((job!.payload as WriteOutreachPayload).contacts).toMatchObject([{ name: "Mia Chen", notes: "Same college" }]);
  });
});

async function completeResearchWithResume(worker: Awaited<ReturnType<typeof addWorker>>) {
  await report(worker, found);
  await report(worker, researched);
  await report(worker, written);
  await writeMessages(db, worker);
}

describe("sending", () => {
  it("remembers the person's own wording and locks what was sent", async () => {
    const { userId, worker, id } = await person({ withResume: false });
    await completeResearch(db, worker);
    const [contact] = await listContacts(db, userId, id);
    const email = contact!.messages.find((m) => m.kind === "email")!;
    await editMessage(db, userId, email.id, { subject: "hey", body: "My own words" });
    await markMessage(db, userId, email.id, true);
    await editMessage(db, userId, email.id, { subject: "x", body: "Too late" });
    expect(await ownEdits(db, userId)).toEqual(["My own words"]);
    // Asking for new drafts must not remove what was already sent.
    await writeTo(db, userId, contact!.id);
    expect((await listContacts(db, userId, id))[0]!.messages).toMatchObject([{ body: "My own words" }]);
  });

  it("is private to its owner", async () => {
    const mine = await person({ withResume: false });
    await completeResearch(db, mine.worker);
    const [contact] = await listContacts(db, mine.userId, mine.id);
    const theirs = await addUser(db);
    expect(await markMessage(db, theirs, contact!.messages[0]!.id, true)).toBeNull();
    expect(await markContact(db, theirs, contact!.id, "accepted", true)).toBeNull();
    await setContactEmail(db, theirs, contact!.id, "x@y.test");
    await writeTo(db, theirs, contact!.id);
    expect(await addContact(db, theirs, mine.id, { name: "Eve", title: "", notes: "", profileUrl: null })).toBeNull();
    expect(await resumePdf(db, theirs, mine.id)).toBeNull();
    expect(await listContacts(db, theirs)).toEqual([]);
    expect((await listContacts(db, mine.userId, mine.id))[0]).toMatchObject({ email: "sam.lee@stripe.com", acceptedAt: null, messages: { length: 5 } });
  });
});

describe("what to do next", () => {
  const sent = new Date("2026-12-24T12:00:00"); // A Thursday.
  const contact = (more = {}) => ({ id: "c", name: "Sam", email: "s@x.dev", acceptedAt: null, repliedAt: null, messages: [
    { id: "1", kind: "email" as const, sentAt: sent as Date | null },
    { id: "2", kind: "email_followup" as const, sentAt: null },
    { id: "3", kind: "linkedin_open" as const, sentAt: null },
    { id: "4", kind: "linkedin_applied" as const, sentAt: null },
  ], ...more });
  const target = { status: "applied" as const, role: { title: "Intern" } };

  it("follows up two working days later", () => {
    expect(followUpDate(sent).toDateString()).toBe("Mon Dec 28 2026");
    expect(nextSteps(target, [contact()], new Date("2026-12-26"))).toMatchObject([{ text: "Follow up with Sam", due: followUpDate(sent) }]);
  });
  it("puts an accepted invite first, and stops once they reply", () => {
    expect(nextSteps(target, [contact({ acceptedAt: sent })], new Date("2026-12-29"))[0]!.text).toContain("accepted your invite");
    expect(nextSteps(target, [contact({ repliedAt: sent })])).toEqual([]);
  });
});

describe("the tailored resume", () => {
  it("is one page of real text, with the person's own contact details", async () => {
    const { userId, worker, id } = await person();
    await completeResearchWithResume(worker);
    const file = (await resumePdf(db, userId, id))!;
    expect(file).toMatchObject({ pages: 1, filename: "Asha-Rao-Resume.pdf" });
    const text = (await readPdf(file.bytes)).lines.map((l) => (typeof l === "string" ? l : l.text)).join("\n");
    expect(text).toContain("Asha Rao");
    expect(text).toContain("+91 99999 00000");
    expect(text).toContain("Built a payments consumer in Java.");
  });

  it("tightens before it spills onto a second page", async () => {
    const entry = (n: number) => ({ ...written.resume.sections[0]!.entries[0]!, bullets: Array.from({ length: n }, () => ({ text: "Built a payments consumer in Java that handled retries and duplicates for every incoming event, then wrote up how it worked.", from: [] })) });
    const section = (n: number) => ({ sections: Array.from({ length: n }, () => ({ title: "Experience", entries: [entry(4)], lines: [] })) });
    expect((await renderResume({ name: "A", contact: [] }, section(6))).pages).toBe(1);
    expect((await renderResume({ name: "A", contact: [] }, section(9))).pages).toBe(2);
  });

  it("takes edits, and keeps a new answer for the next form", async () => {
    const { userId, worker, id } = await person();
    await completeResearchWithResume(worker);
    expect(await editApplication(db, userId, id, { part: "answer", index: 0 }, "No, I am a citizen.")).toBe(true);
    expect(await editApplication(db, userId, id, { part: "bullet", section: 0, entry: 0, bullet: 9 }, "x")).toBe(false);
    expect(await listSavedAnswers(db, userId)).toMatchObject([{ question: "Will you need a visa?", answer: "No, I am a citizen." }]);
  });
});
