import type { FillFormPayload, FillFormResult, FormReview, JobReport, SubmitFormResult } from "@applier/shared";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Claude } from "../src/claude.ts";
import { isSupported, settle } from "../src/forms/answer.ts";
import { FormDesk } from "../src/forms/desk.ts";
import { fromProfile, isSecret, pickOption, splitPhone } from "../src/forms/match.ts";
import { proofIn } from "../src/forms/page.ts";
import type { Field } from "../src/forms/read-form.ts";
import { practiceSite } from "./practice-site.ts";

const field = (label: string, more: Partial<Field> = {}): Field => ({ key: "1", label, widget: "text", required: true, options: [], value: "", hint: "", ...more });
const contact = { fullName: "Asha Devi Rao", email: "asha@example.test", phone: "+91 98765 43210", location: "Vellore, India", linkedin: "https://linkedin.com/in/asha", github: null, website: null, x: null };

describe("matching answers to a form", () => {
  it("picks the choice that was meant, and none when it is not clear", () => {
    expect(pickOption(["Yes", "No"], "yes")).toBe("Yes");
    expect(pickOption(["Yes, professionally", "No"], "Yes")).toBe("Yes, professionally");
    expect(pickOption(["Yes, now", "Yes, later", "No"], "Yes")).toBeNull();
    expect(pickOption(["Male", "Female"], "Prefer not to say")).toBeNull();
    expect(pickOption(["None", "No"], "No")).toBe("No");
  });

  it("splits a phone number by the codes a form offers", () => {
    expect(splitPhone("+91 98765 43210")).toEqual({ code: "91", rest: "9876543210" });
    expect(splitPhone("+919876543210", ["+9", "+91", "+1"])).toEqual({ code: "91", rest: "9876543210" });
    expect(splitPhone("98765 43210")).toEqual({ code: null, rest: "9876543210" });
  });

  it.each([
    ["First Name", "Asha"],
    ["Last name", "Devi Rao"],
    ["Legal Name", "Asha Devi Rao"],
    ["Email Address", "asha@example.test"],
    ["LinkedIn URL", "https://linkedin.com/in/asha"],
    ["Current location", "Vellore, India"],
    ["GitHub", null],
    ["Name of the person who referred you", undefined],
    ["Company name", undefined],
    ["What is your current country of residence?", undefined],
  ])("%s", (label, expected) => expect(fromProfile(field(label), { contact, coverNote: "" }, [])).toBe(expected));

  it("takes personal facts only from the person", () => {
    const person = { workAuthorization: "India", compensation: null, availability: "From May" } as FillFormPayload["person"];
    const ok = (label: string, source: string | null) => isSupported(field(label), source, { person, contact }, [{ id: "s1" }]);
    expect(ok("Will you need a visa?", "facts")).toBe(false);
    expect(ok("Will you need a visa?", "s1")).toBe(true);
    expect(ok("Will you need a visa?", "s9")).toBe(false);
    expect(ok("Will you need a visa?", "workAuthorization")).toBe(true);
    expect(ok("Do you have a criminal record?", "workAuthorization")).toBe(false);
    expect(ok("Expected salary", "compensation")).toBe(false);
    expect(ok("How many years of Java?", "facts")).toBe(true);
    expect(isSecret("Aadhaar number")).toBe(true);
    expect(isSecret("PAN card number")).toBe(true);
    expect(isSecret("Company")).toBe(false);
  });

  it("puts answers in the form a field takes", () => {
    expect(settle(field("DOB", { widget: "date" }), "5/11/2005")).toBe("2005-11-05");
    expect(settle(field("DOB", { widget: "date" }), "sometime")).toBeNull();
    expect(settle(field("Notice", { hint: "[number] days" }), "30 days")).toBe("30");
    expect(settle(field("Tools", { widget: "boxes", options: ["Kafka", "Redis"] }), "Redis, Kafka")).toBe("Redis | Kafka");
    expect(settle(field("Tools", { widget: "boxes", options: ["Kafka", "Redis"] }), "Redis, Cobol")).toBeNull();
  });

  it("believes only a real confirmation", () => {
    expect(proofIn("Thank you for applying to Ledgerly", "")).toBe("Thank you for applying to Ledgerly");
    expect(proofIn("Application Submitted Successfully", "")).toBeTruthy();
    expect(proofIn("Your application was not submitted", "")).toBeNull();
    expect(proofIn("There was an error. Application submitted twice", "")).toBeNull();
    expect(proofIn("Thank you for applying", "Thank you for applying")).toBeNull();
    expect(proofIn("Submit application", "")).toBeNull();
  });
});

/** Answers by what is asked. */
function standIn(asked: (input: unknown) => void) {
  const say = (q: string) =>
    /java/i.test(q) ? ["Yes", "facts"] : /bengaluru/i.test(q) ? ["Yes", "targetLocations"] : /used/i.test(q) ? ["Kafka | Redis", "facts"] : /why/i.test(q) ? ["Your ledger work.", "written"] : /sms/i.test(q) ? ["Yes, I consent", "s1"] : /gender/i.test(q) ? ["Female", "facts"] : [null, null];
  return {
    ask: async ({ input }: { input: { fields?: { id: string; question: string }[]; drafts?: { id: string; text: string }[] } }) => {
      asked(input);
      return input.drafts ? { drafts: input.drafts } : { answers: input.fields!.map((f) => ({ id: f.id, answer: say(f.question)[0], source: say(f.question)[1] })) };
    },
  } as unknown as Claude;
}

describe.concurrent("a real browser on practice forms", () => {
  const cleanUp: (() => Promise<void>)[] = [];
  afterAll(() => Promise.all(cleanUp.map((end) => end())));

  /** A site and a browser of its own for each test, so they can run side by side. */
  async function setUp() {
    const site = await practiceSite();
    const onSubmitted = vi.fn(async (_id: string, _proof: string) => {});
    const asked = vi.fn();
    const desk = new FormDesk({ claude: standIn(asked), onSubmitted, headless: true, isAllowed: async () => true, confirmMs: 5000 });
    cleanUp.push(async () => (site.close(), desk.dispose()));
    const payload = payloadFor(site.url);
    const reviewOf = async (p: FillFormPayload) => (resultOf<Extract<FillFormResult, { outcome: "filled" }>>(await desk.fill(p, run))).review;
    const send = async (p: FillFormPayload, review: FormReview) => resultOf<SubmitFormResult>(await desk.submit({ ...p, approved: review.fields, agrees: review.agrees }, run));
    return { site, desk, onSubmitted, asked, payload, reviewOf, send };
  }

  const run = { signal: new AbortController().signal, onActivity: () => {} };
  const payloadFor = (urlOf: (path: string) => string) => (path: string, more: Partial<FillFormPayload> = {}): FillFormPayload => ({
    targetId: path,
    companyName: "Ledgerly",
    roleTitle: "Backend Intern",
    url: urlOf(path),
    companyUrls: [],
    trustedHost: "127.0.0.1",
    contact,
    resume: { filename: "Asha-Rao-Resume.pdf", base64: Buffer.from("%PDF-1.4 test").toString("base64") },
    coverNote: "Hello",
    prepared: [],
    person: { name: "Asha", about: null, education: null, skills: "Java, Kafka, Redis", targetRoles: [], targetLevels: [], targetLocations: "Bengaluru", workAuthorization: null, links: [], availability: null, compensation: null, writingSamples: null, ownEdits: [], savedAnswers: [{ question: "Gender", answer: "Female" }] },
    facts: [],
    research: { overview: "x", snapshot: null, hiring: null, recent: [], stack: [], roles: [], people: [], emailFormat: null, angles: [], concerns: [] },
    answers: [],
    ...more,
  });
  const resultOf = <T>(report: JobReport) => (report as { result: T }).result;

  it("fills in a form behind an Apply link, sends nothing until told, then sends it once", async () => {
    const { site, desk, onSubmitted, asked, payload, reviewOf, send } = await setUp();
    const p = payload("job-works");
    const review = await reviewOf(p);
    expect(Object.fromEntries(review.fields.map((f) => [f.label, f.value]))).toEqual({
      Resume: "Asha-Rao-Resume.pdf",
      "Full name": "Asha Devi Rao",
      Email: "asha@example.test",
      "Country code": "+91",
      "Mobile phone": "9876543210",
      "LinkedIn Profile": "https://linkedin.com/in/asha",
      Gender: "Female",
      "Do you know Java?": "Yes, professionally",
      "Can you work from Bengaluru?": "Yes",
      "Which have you used?": "Kafka | Redis",
      "Why this team?": "Your ledger work.",
    });
    expect(review).toMatchObject({ host: "127.0.0.1", todo: [], agrees: ["I agree to the privacy policy"] });
    expect(site.received).toEqual([]);
    // Contact details go into the form and never to Claude.
    expect(JSON.stringify(asked.mock.calls)).not.toMatch(/asha@example|98765|linkedin\.com/);

    expect(await send(p, review)).toEqual({ outcome: "submitted", proof: "Thank you for applying! We have received your application." });
    expect(site.received).toEqual([
      expect.objectContaining({ name: "Asha Devi Rao", email: "asha@example.test", code: "91", phone: "9876543210", gender: "Female", java: "Yes, professionally", bengaluru: "Yes", used: "Kafka,Redis", why: "Your ledger work.", trap: "", consent: "on", file: "Asha-Rao-Resume.pdf" }),
    ]);
    expect(site.received[0]).not.toHaveProperty("news");
    expect(site.received[0]).not.toHaveProperty("sms");
    expect(onSubmitted).not.toHaveBeenCalled();
  }, 60_000);

  it("fills it in again when the window is gone, and sends only what was approved", async () => {
    const { site, desk, onSubmitted, asked, payload, reviewOf, send } = await setUp();
    const p = payload("works");
    const review = await reviewOf(p);
    const count = site.received.length;
    const changed = { ...review, fields: review.fields.map((f) => (f.label === "Email" ? { ...f, value: "someone@else.test" } : f)) };
    expect(await send(p, changed)).toMatchObject({ outcome: "not_sent" });
    expect(site.received).toHaveLength(count);
    await desk.dispose();
    expect(await send(p, review)).toMatchObject({ outcome: "submitted" });
    expect(site.received).toHaveLength(count + 1);
  }, 60_000);

  it("asks what only the person knows, and uses the answer", async () => {
    const { site, desk, onSubmitted, asked, payload, reviewOf, send } = await setUp();
    const person = { ...payload("ask").person, savedAnswers: [] };
    const report = await desk.fill(payload("ask", { person }), run);
    expect(report).toEqual({ status: "needs_input", questions: [{ prompt: "Gender", options: ["Male", "Female", "Don't want to disclose"] }] });
    const review = await reviewOf(payload("ask", { person, answers: [{ question: "Gender", answer: "Don't want to disclose" }] }));
    expect(review.fields).toContainEqual({ label: "Gender", value: "Don't want to disclose", by: "you" });
  }, 60_000);

  it("leaves a captcha to the person, and notices when they send it", async () => {
    const { site, desk, onSubmitted, asked, payload, reviewOf, send } = await setUp();
    const p = payload("captcha");
    const review = await reviewOf(p);
    expect(review.todo).toEqual(["Complete the check that shows you're a person", "Read and tick what they ask you to agree to", "Press their button to send it"]);
    const count = site.received.length;
    expect(await send(p, review)).toMatchObject({ outcome: "not_sent" });
    expect(site.received).toHaveLength(count);
    // The person, in the window.
    const sheet = (desk as unknown as { sheets: Map<string, { open: { page: import("playwright-core").Page } }> }).sheets.get("captcha")!;
    await sheet.open.page.click("button[type=submit]");
    await vi.waitFor(() => expect(onSubmitted).toHaveBeenCalledWith("captcha", expect.stringContaining("Thank you for applying")), 8000);
  }, 60_000);

  it.each([
    ["silent", { outcome: "unconfirmed" }],
    ["refuses", { outcome: "not_sent", reason: expect.stringContaining("Phone number is not valid") }],
    ["challenge", { outcome: "not_sent", review: { todo: ["Complete the check that shows you're a person"] } }],
  ])("is honest when a site %s", async (mode, expected) => {
    const { site, desk, onSubmitted, asked, payload, reviewOf, send } = await setUp();
    const p = payload(mode);
    expect(await send(p, await reviewOf(p))).toMatchObject(expected);
  }, 60_000);

  it("stops at an unknown site and at a login page", async () => {
    const { site, desk, onSubmitted, asked, payload, reviewOf, send } = await setUp();
    expect(resultOf(await desk.fill(payload("works", { trustedHost: null }), run))).toMatchObject({ outcome: "stopped", unknownHost: "127.0.0.1" });
    expect(resultOf(await desk.fill(payload("login", { trustedHost: null }), run))).toMatchObject({ outcome: "stopped", reason: expect.stringContaining("account") });
  }, 60_000);
});
