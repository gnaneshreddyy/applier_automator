import type { ResearchPayload } from "@applier/shared";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { needsEncryption, type Db } from "../src/server/db/client.ts";
import { job, targetEvent } from "../src/server/db/schema.ts";
import { consumeCode, createCode, releaseCode } from "../src/server/services/codes.ts";
import { claimJob, finishJob, heartbeat } from "../src/server/services/jobs.ts";
import { answerQuestion, listOpenQuestions } from "../src/server/services/questions.ts";
import {
  createTarget,
  deleteTarget,
  getTarget,
  listTargets,
  rerunTarget,
  setTargetStatus,
} from "../src/server/services/targets.ts";
import { authenticateWorker, pairWorker, workerState } from "../src/server/services/workers.ts";
import { factsAbout } from "../src/server/services/facts.ts";
import { getResumeFile, profileInput, resumeProblem, saveProfile, saveResume } from "../src/server/services/profile.ts";
import { addUser, addWorker, claimAndReport, completeResearch, found, researched, testDb, writeMessages } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

const expireLeases = (userId: string) =>
  db.update(job).set({ leaseUntil: new Date(Date.now() - 1000) }).where(eq(job.userId, userId));
const makeRunnable = (userId: string) => db.update(job).set({ runAfter: new Date(0) }).where(eq(job.userId, userId));

describe("adding companies", () => {
  it("looks the company up, then researches it", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    const added = await createTarget(db, userId, "stripe - backend intern", "web");
    expect(added).toMatchObject({ isNew: true, target: { status: "queued", companyName: "stripe" } });

    // Nothing to tell the person until the research is in.
    expect((await claimAndReport(db, worker, { status: "done", result: found }))!.notices).toEqual([]);
    expect((await claimAndReport(db, worker, { status: "done", result: researched }))!.notices).toEqual([]);
    // Without a resume there is nothing honest to tailor, so it goes straight to the messages.
    const outcome = await writeMessages(db, worker);
    expect(outcome!.notices).toMatchObject([{ kind: "target", target: { status: "ready", companyName: "Stripe" } }]);

    const saved = await getTarget(db, userId, added!.target.id);
    expect(saved!.research).toEqual(researched);
    expect(saved!.events.map((e) => e.message)).toEqual([
      "Messages written for 1 person",
      "Writing to people there on Test laptop",
      "Research finished: 1 matching role, 1 person to reach",
      "Researching on Test laptop",
      "Careers page found",
      "Looking for the careers page on Test laptop",
      "Added from the website",
    ]);
    expect((await listTargets(db, userId))[0]!.lastEvent!.message).toContain("Messages written");
  });

  it("gives research the profile as it is when work starts, without contact details", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    await createTarget(db, userId, "Stripe", "web");
    await claimAndReport(db, worker, { status: "done", result: found });
    await saveProfile(db, userId, { skills: "Go, Postgres", phone: "+91 99999 00000", roles: ["backend"], levels: ["internship"] });
    const claimed = (await claimJob(db, worker)).job!;
    expect(claimed.type).toBe("research_company");
    expect(claimed.payload).toMatchObject({ careersUrl: found.outcome === "found" && found.careersUrl, person: { skills: "Go, Postgres", targetLevels: ["Internship"] } });
    expect((claimed.payload as ResearchPayload).person.targetRoles).toMatchObject([{ role: "Backend" }]);
    expect(JSON.stringify(claimed.payload)).not.toContain("99999");
  });

  it("asks before researching a company with nothing open", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    const id = (await createTarget(db, userId, "Stripe", "web"))!.target.id;
    const outcome = await claimAndReport(db, worker, { status: "done", result: { ...found, openings: "none" } });
    expect(outcome!.notices).toMatchObject([{ target: { status: "no_openings" } }]);
    expect((await claimJob(db, worker)).job).toBeNull();
    expect(await rerunTarget(db, userId, id, "research")).toBe(true);
    expect((await claimJob(db, worker)).job!.type).toBe("research_company");
  });

  it("notices the same company, but allows a different role", async () => {
    const userId = await addUser(db);
    await createTarget(db, userId, "Hugging Face - ML intern", "web");
    expect((await createTarget(db, userId, "hugging-face", "web"))!.isNew).toBe(false);
    expect((await createTarget(db, userId, "Hugging Face, ml intern", "web"))!.isNew).toBe(false);
    expect((await createTarget(db, userId, "Hugging Face - infra intern", "web"))!.isNew).toBe(true);
  });

  it("allows a company again once the earlier try has ended", async () => {
    const userId = await addUser(db);
    const first = await createTarget(db, userId, "Linear", "web");
    await setTargetStatus(db, userId, first!.target.id, "rejected");
    expect((await createTarget(db, userId, "Linear", "web"))!.isNew).toBe(true);
  });
});

describe("the queue", () => {
  it("gives a job to one worker only", async () => {
    const userId = await addUser(db);
    const [a, b] = [await addWorker(db, userId), await addWorker(db, userId)];
    await createTarget(db, userId, "Vercel", "web");
    const claims = await Promise.all([claimJob(db, a), claimJob(db, b)]);
    expect(claims.filter((c) => c.job)).toHaveLength(1);
  });

  it("hands over a job whose worker went quiet, and ignores the late report", async () => {
    const userId = await addUser(db);
    const [a, b] = [await addWorker(db, userId), await addWorker(db, userId)];
    await createTarget(db, userId, "Vercel", "web");
    const first = (await claimJob(db, a)).job!;
    expect((await claimJob(db, b)).job).toBeNull();

    await expireLeases(userId);
    const second = (await claimJob(db, b)).job!;
    expect(second.id).toBe(first.id);
    expect(await heartbeat(db, a, first.id, first.leaseId)).toBe(false);
    expect(await finishJob(db, a, first.id, first.leaseId, { status: "done", result: found })).toBeNull();
    expect(await finishJob(db, b, second.id, second.leaseId, { status: "done", result: found })).not.toBeNull();
  });

  it("gives up after repeated crashes and says so", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    await createTarget(db, userId, "Vercel", "web");
    for (let i = 0; i < 3; i++) {
      expect((await claimJob(db, worker)).job).not.toBeNull();
      await expireLeases(userId);
    }
    const last = await claimJob(db, worker);
    expect(last.job).toBeNull();
    expect(last.notices).toMatchObject([{ kind: "target", target: { status: "failed" } }]);
  });

  it("retries with a delay, then stops", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    await createTarget(db, userId, "Vercel", "web");
    const report = { status: "failed", error: "Network dropped", retryable: true } as const;
    for (let i = 0; i < 2; i++) {
      expect((await claimAndReport(db, worker, report))!.notices).toEqual([]);
      expect((await claimJob(db, worker)).job).toBeNull();
      await makeRunnable(userId);
    }
    expect((await claimAndReport(db, worker, report))!.notices).toMatchObject([{ target: { status: "failed" } }]);
  });

  it("does not count waiting for the plan limit as an attempt", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    const added = await createTarget(db, userId, "Vercel", "web");
    for (let i = 0; i < 5; i++) {
      await claimAndReport(db, worker, { status: "deferred", reason: "Claude limit reached", retryInMs: 60_000 });
      await makeRunnable(userId);
    }
    expect((await getTarget(db, userId, added!.target.id))!.status).toBe("queued");
  });

  it("rejects a result with an unsafe link", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    const added = await createTarget(db, userId, "Vercel", "web");
    await claimAndReport(db, worker, { status: "done", result: { ...found, careersUrl: "javascript:alert(1)" } });
    const saved = await getTarget(db, userId, added!.target.id);
    expect(saved).toMatchObject({ status: "queued", careersUrl: null });
  });

  it("stops the job when the person closes the company", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    const added = await createTarget(db, userId, "Vercel", "web");
    const claimed = (await claimJob(db, worker)).job!;
    await setTargetStatus(db, userId, added!.target.id, "closed");
    expect(await heartbeat(db, worker, claimed.id, claimed.leaseId)).toBe(false);
    expect(await finishJob(db, worker, claimed.id, claimed.leaseId, { status: "done", result: found })).toBeNull();
    expect((await getTarget(db, userId, added!.target.id))!.status).toBe("closed");
  });

  it("checks again only when nothing is running", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    const added = await createTarget(db, userId, "Vercel", "web");
    expect(await rerunTarget(db, userId, added!.target.id, "lookup")).toBe(false);
    await completeResearch(db, worker);
    expect(await rerunTarget(db, userId, added!.target.id, "lookup")).toBe(true);
    expect((await claimJob(db, worker)).job).not.toBeNull();
  });
});

describe("questions", () => {
  it("parks the job until every question is answered, then passes the answers back", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    const added = await createTarget(db, userId, "Mercury", "web");
    await claimAndReport(db, worker, {
      status: "needs_input",
      questions: [
        { prompt: "Which Mercury?", options: ["The bank", "The insurer"] },
        { prompt: "Which country?", options: [] },
      ],
    });
    const open = await listOpenQuestions(db, userId);
    expect(open).toHaveLength(2);
    expect((await claimJob(db, worker)).job).toBeNull();

    // Both answered at the same moment, as from phone and laptop.
    const [first, second] = open.map((q) => q.question);
    await Promise.all([
      answerQuestion(db, userId, first!.id, "The bank"),
      answerQuestion(db, userId, second!.id, "US"),
    ]);
    expect(await answerQuestion(db, userId, first!.id, "The insurer")).toBeNull();

    const resumed = (await claimJob(db, worker)).job!;
    expect((resumed.payload as { answers: unknown }).answers).toEqual([
      { question: "Which Mercury?", answer: "The bank" },
      { question: "Which country?", answer: "US" },
    ]);
    expect((await getTarget(db, userId, added!.target.id))!.status).toBe("researching");
  });

  it("withdraws questions when the company is closed", async () => {
    const userId = await addUser(db);
    const worker = await addWorker(db, userId);
    const added = await createTarget(db, userId, "Mercury", "web");
    await claimAndReport(db, worker, { status: "needs_input", questions: [{ prompt: "Which?", options: [] }] });
    await setTargetStatus(db, userId, added!.target.id, "closed");
    expect(await listOpenQuestions(db, userId)).toEqual([]);
  });
});

describe("two people on one site", () => {
  it("cannot see or touch each other's companies, questions or jobs", async () => {
    const [mine, theirs] = [await addUser(db), await addUser(db)];
    const [myWorker, theirWorker] = [await addWorker(db, mine), await addWorker(db, theirs)];
    const id = (await createTarget(db, mine, "Mercury", "web"))!.target.id;

    expect((await claimJob(db, theirWorker)).job).toBeNull();
    const claimed = (await claimJob(db, myWorker)).job!;
    expect(await heartbeat(db, theirWorker, claimed.id, claimed.leaseId)).toBe(false);
    expect(await finishJob(db, theirWorker, claimed.id, claimed.leaseId, { status: "done", result: found })).toBeNull();
    await finishJob(db, myWorker, claimed.id, claimed.leaseId, {
      status: "needs_input",
      questions: [{ prompt: "Which?", options: [] }],
    });
    const [asked] = await listOpenQuestions(db, mine);

    expect(await listTargets(db, theirs)).toEqual([]);
    expect(await listOpenQuestions(db, theirs)).toEqual([]);
    expect(await getTarget(db, theirs, id)).toBeNull();
    expect(await answerQuestion(db, theirs, asked!.question.id, "x")).toBeNull();
    expect(await setTargetStatus(db, theirs, id, "closed")).toBeNull();
    expect(await rerunTarget(db, theirs, id, "lookup")).toBe(false);
    expect(await deleteTarget(db, theirs, id)).toBe(false);
    expect((await getTarget(db, mine, id))!.status).toBe("needs_input");
  });
});

describe("codes and laptop tokens", () => {
  it("work once, only for their purpose, and ignore case and dashes", async () => {
    const userId = await addUser(db);
    const code = await createCode(db, userId, "invite");
    expect(await consumeCode(db, "pair_worker", code)).toBeNull();
    expect(await consumeCode(db, "invite", code.toLowerCase().replaceAll("-", " "))).toBe(userId);
    expect(await consumeCode(db, "invite", code)).toBeNull();
    await releaseCode(db, code);
    expect(await consumeCode(db, "invite", code)).toBe(userId);
  });

  it("only accept a real token", async () => {
    const userId = await addUser(db);
    const paired = await pairWorker(db, await createCode(db, userId, "pair_worker"), "Laptop");
    expect(await authenticateWorker(db, `Bearer ${paired!.token}`)).toMatchObject({ userId });
    expect(await authenticateWorker(db, `Bearer ${paired!.token.slice(0, -1)}x`)).toBeNull();
    expect(await authenticateWorker(db, null)).toBeNull();
  });

  it("report whether a laptop is reachable", () => {
    const now = Date.now();
    expect(workerState({ lastSeenAt: null, claudeReady: null }, now)).toBe("offline");
    expect(workerState({ lastSeenAt: new Date(now - 5 * 60_000), claudeReady: true }, now)).toBe("offline");
    expect(workerState({ lastSeenAt: new Date(now - 5000), claudeReady: false }, now)).toBe("claude_not_ready");
    expect(workerState({ lastSeenAt: new Date(now - 5000), claudeReady: true }, now)).toBe("online");
  });
});

describe("resume", () => {
  it("comes back byte for byte, and a new one replaces the old", async () => {
    const userId = await addUser(db);
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0, 255, 128, 10, 13]);
    await saveResume(db, userId, "old.pdf", new Uint8Array([1]));
    await saveResume(db, userId, "cv.pdf", bytes);
    const file = await getResumeFile(db, userId);
    expect(file!.filename).toBe("cv.pdf");
    expect([...file!.bytes]).toEqual([...bytes]);
    expect(resumeProblem("cv.pdf", bytes)).toBeNull();
    expect(resumeProblem("cv.docx", bytes)).toContain("not a PDF");
  });
});

describe("the database connection", () => {
  it.each([
    ["postgres://u:p@db.example.test:6543/postgres", true],
    ["postgres://u:p@db.example.test/postgres?sslmode=verify-full", false],
    ["postgres://u:p@localhost:5432/postgres", false],
  ])("%s is forced to encrypt: %s", (url, expected) => expect(needsEncryption(url)).toBe(expected));
});

describe("history", () => {
  it("is removed with the company", async () => {
    const userId = await addUser(db);
    const id = (await createTarget(db, userId, "Vercel", "web"))!.target.id;
    expect(await deleteTarget(db, userId, id)).toBe(true);
    expect(await db.select().from(targetEvent).where(eq(targetEvent.targetId, id))).toEqual([]);
  });
});

it("takes as much about someone as they care to write, and uses all of it", async () => {
  const lines = Array.from({ length: 1500 }, (_, i) => `- Built service number ${i} in Java, which handled the orders of a small shop`);
  const about = profileInput.shape.about.parse(lines.join("\n"));
  expect(about!.length).toBeGreaterThan(100_000);
  const userId = await addUser(db);
  await saveProfile(db, userId, { about });
  expect((await factsAbout(db, userId)).facts).toHaveLength(1500);
});
