import { isExpectedHost, type FillFormPayload, type FillFormResult, type FormReview, type JobReport, type SubmitFormPayload, type SubmitFormResult } from "@applier/shared";
import { chromium, type Browser, type Page } from "playwright-core";
import type { Claude } from "../claude.ts";
import type { RunOptions } from "../jobs/run-options.ts";
import { isPublic } from "../posting.ts";
import { decide, type Decided } from "./answer.ts";
import { isDemographic, isResumeField, isStatement, isUnclear } from "./match.ts";
import { attachResume, complaints, fillAll, matches, NoFormError, openForm, pressSubmit, proofIn, readLists, textOf, tickStatements, type OpenForm } from "./page.ts";
import { readForm, type Field } from "./read-form.ts";

export interface DeskOptions {
  claude: Claude;
  /** Told when the person finished a form in its window and the site confirmed it. */
  onSubmitted: (targetId: string, proof: string) => Promise<void>;
  headless?: boolean;
  /** Whether an address may be opened. Replaced in tests, whose forms are on this computer. */
  isAllowed?: (url: URL) => Promise<boolean>;
  /** How long to look for the site's confirmation. */
  confirmMs?: number;
}

interface Sheet {
  open: OpenForm;
  review: FormReview;
  /** What the page said before anything was sent, so old words are not taken for a confirmation. */
  before: string;
  isBusy: boolean;
  timer?: NodeJS.Timeout;
}

const CHECK = "Complete the check that shows you're a person";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The application forms open on this laptop, one window tab for each company. */
export class FormDesk {
  private browser: Promise<Browser> | null = null;
  private readonly sheets = new Map<string, Sheet>();
  private readonly options: DeskOptions;

  constructor(options: DeskOptions) {
    this.options = options;
  }

  async fill(payload: FillFormPayload, run: RunOptions): Promise<JobReport> {
    const done = (result: FillFormResult): JobReport => ({ status: "done", result });
    const url = new URL(payload.url);
    if (!(await (this.options.isAllowed ?? isPublic)(url).catch(() => false))) return done({ outcome: "stopped", reason: "The job's address isn't a public web page", unknownHost: null });
    this.close(payload.targetId);

    run.onActivity(`Opening the form at ${url.hostname}`);
    const page = await this.newPage();
    let isKept = false;
    try {
      const open = await openForm(page, payload.url, run.signal);
      const host = new URL(open.frame.url()).hostname;
      if (!isExpectedHost(host, payload.companyUrls, payload.trustedHost)) {
        return done({ outcome: "stopped", reason: `The form is on ${host}, which isn't the company's own site or a job board I know`, unknownHost: host });
      }
      await readLists(open.frame, open.form.fields);
      run.onActivity("Working out the answers");
      const decided = await decide(this.options.claude, open.form.fields, payload, run);
      if (decided.ask.length) return { status: "needs_input", questions: decided.ask.slice(0, 10).map(asQuestion) };

      run.onActivity("Filling in the form");
      const before = await textOf(open.page);
      const attached = await attachResume(open, payload.resume).catch(() => false);
      const wanted = open.form.fields.flatMap((field) => {
        const answer = decided.answers.get(field.key);
        return answer ? [{ field, answer }] : [];
      });
      const failed = await fillAll(open, wanted, run.signal);
      const review = await this.review(open, { decided, wanted, failed, host, resume: attached ? payload.resume.filename : null });
      const sheet: Sheet = { open, review, before, isBusy: false };
      this.sheets.set(payload.targetId, sheet);
      this.watch(payload.targetId, sheet);
      isKept = true;
      if (review.todo.length) await open.page.bringToFront().catch(() => {});
      return done({ outcome: "filled", review });
    } catch (error) {
      run.signal.throwIfAborted();
      if (error instanceof NoFormError) return done({ outcome: "stopped", reason: error.message, unknownHost: null });
      throw error;
    } finally {
      if (!isKept) for (const p of page.context().pages()) await p.close().catch(() => {});
    }
  }

  /** Sends what was approved, and only that. Presses the button once at most. */
  async submit(payload: SubmitFormPayload, run: RunOptions): Promise<JobReport> {
    const done = (result: SubmitFormResult): JobReport => ({ status: "done", result });
    let sheet = this.sheets.get(payload.targetId);
    if (!sheet || sheet.open.page.isClosed()) {
      const report = await this.fill({ ...payload, answers: [...payload.answers, ...payload.approved.map((f) => ({ question: f.label, answer: f.value }))] }, run);
      if (report.status !== "done") return report.status === "needs_input" ? { status: "failed", error: "The form asks something new. Fill it in again", retryable: false } : report;
      const result = report.result as FillFormResult;
      if (result.outcome === "stopped") return { status: "failed", error: result.reason, retryable: false };
      sheet = this.sheets.get(payload.targetId)!;
    }
    const { open } = sheet;
    const notSent = (reason: string, todo: string[] = []) => {
      sheet.review = { ...sheet.review, todo: [...new Set([...sheet.review.todo, ...todo])] };
      return done({ outcome: "not_sent", reason, review: sheet.review });
    };
    sheet.isBusy = true;
    let isPressed = false;
    try {
      const form = await readForm(open.frame);
      if (!form) return notSent("The form is no longer open. Fill it in again", ["Fill the form in again"]);
      const agrees = form.fields.filter(isStatement).map((f) => f.label.slice(0, 600));
      const isSame = matches(form.fields, payload.approved) && sameList(sheet.review.fields, payload.approved) && agrees.every((a) => payload.agrees.includes(a));
      if (!isSame) return notSent("Something on the form changed since you approved it, so have another look");
      if (sheet.review.todo.length) return notSent("The form needs you");
      if (form.hasVisibleCheck) return notSent("The site wants to see that you're a person", [CHECK, "Press their button to send it"]);

      await tickStatements(open.frame, form.fields, payload.agrees);
      run.onActivity("Sending your application");
      run.signal.throwIfAborted();
      isPressed = true;
      await pressSubmit(open.frame);
      const until = Date.now() + (this.options.confirmMs ?? 45_000);
      while (Date.now() < until) {
        await pause(500);
        const proof = proofIn(await textOf(open.page), sheet.before);
        if (proof) {
          this.stopWatching(sheet);
          return done({ outcome: "submitted", proof });
        }
        const now = await readForm(open.frame).catch(() => null);
        if (now?.hasVisibleCheck) {
          await open.page.bringToFront().catch(() => {});
          return notSent("The site wants to see that you're a person", [CHECK]);
        }
        const problems = now && Date.now() > until - (this.options.confirmMs ?? 45_000) * 0.7 ? await complaints(open.frame) : [];
        if (problems.length) return notSent(`The site didn't accept it: ${problems.join("; ")}`.slice(0, 400), ["Fix what the form marks, then press their button to send it"]);
      }
      return done({ outcome: "unconfirmed", note: `${sheet.review.host} never said whether it went through. Look at the window on your laptop, or for an email from them, before trying again.` });
    } catch (error) {
      if (!isPressed) throw error;
      return done({ outcome: "unconfirmed", note: "The window closed right after sending, so I couldn't see whether it went through. Look for an email from them before trying again." });
    } finally {
      sheet.isBusy = false;
    }
  }

  async dispose() {
    for (const sheet of this.sheets.values()) this.stopWatching(sheet);
    this.sheets.clear();
    const browser = await this.browser?.catch(() => null);
    this.browser = null;
    await browser?.close().catch(() => {});
  }

  private async review(open: OpenForm, at: { decided: Decided; wanted: { field: Field; answer: { value: string; by: "profile" | "you" | "written" } }[]; failed: Set<string>; host: string; resume: string | null }): Promise<FormReview> {
    const form = (await readForm(open.frame)) ?? open.form;
    const isEmpty = (f: Field) => !f.value && f.widget !== "tick" && f.widget !== "file";
    const handled = new Set(at.wanted.filter((w) => !at.failed.has(w.field.key)).map((w) => w.field.label));
    const byHand = [...at.decided.byHand, ...at.wanted.filter((w) => w.field.required && at.failed.has(w.field.key)).map((w) => w.field)];
    // Questions that only appeared after answering another one.
    const appeared = form.fields.filter((f) => f.required && isEmpty(f) && !open.form.fields.some((o) => o.label === f.label));
    const todo = [...byHand, ...appeared].map((f) => `Answer "${f.label.slice(0, 200)}"`);
    if (!at.resume) todo.push("Attach your resume");
    if (form.hasVisibleCheck) todo.push(CHECK);
    const agrees = form.fields.filter((f) => isStatement(f) && !f.value).map((f) => f.label);
    if (todo.length) {
      if (agrees.length) todo.push("Read and tick what they ask you to agree to");
      todo.push("Press their button to send it");
    }
    return {
      host: at.host,
      fields: [
        ...(at.resume ? [{ label: "Resume", value: at.resume, by: "profile" as const }] : []),
        ...at.wanted.filter((w) => !at.failed.has(w.field.key)).map(({ field, answer }) => ({ label: field.label.slice(0, 300), value: answer.value.slice(0, 4000), by: answer.by })),
      ].slice(0, 120),
      blank: form.fields.filter((f) => !f.required && isEmpty(f) && !handled.has(f.label) && !isResumeField(f) && !isUnclear(f)).map((f) => f.label.slice(0, 300)).sort((a, b) => Number(isDemographic(a)) - Number(isDemographic(b))).slice(0, 80),
      agrees: agrees.map((a) => a.slice(0, 600)).slice(0, 12),
      todo: [...new Set(todo)].map((t) => t.slice(0, 400)).slice(0, 30),
    };
  }

  /** Notices when the person sends the form themselves. */
  private watch(targetId: string, sheet: Sheet) {
    const look = async () => {
      const { page } = sheet.open;
      if (page.isClosed() || this.sheets.get(targetId) !== sheet) return;
      const isThere = URL.canParse(page.url()) && !sheet.isBusy;
      const proof = isThere ? proofIn(await textOf(page), sheet.before) : null;
      if (proof && !sheet.isBusy) return void this.options.onSubmitted(targetId, proof).catch(() => {});
      sheet.timer = setTimeout(look, 1500);
    };
    sheet.timer = setTimeout(look, 1500);
  }

  private stopWatching(sheet: Sheet) {
    clearTimeout(sheet.timer);
    for (const [id, s] of this.sheets) if (s === sheet) this.sheets.delete(id);
  }

  private close(targetId: string) {
    const sheet = this.sheets.get(targetId);
    if (!sheet) return;
    this.stopWatching(sheet);
    void sheet.open.page.context().close().catch(() => {});
  }

  /** Every form gets its own empty session, so nothing carries over between companies or between people. */
  private async newPage(): Promise<Page> {
    this.browser ??= launch(this.options.headless ?? false).then((browser) => {
      browser.on("disconnected", () => (this.browser = null));
      return browser;
    });
    try {
      const context = await (await this.browser).newContext({ viewport: this.options.headless ? { width: 1280, height: 900 } : null });
      return await context.newPage();
    } catch (error) {
      this.browser = null;
      throw error;
    }
  }
}

const sameList = (a: FormReview["fields"], b: FormReview["fields"]) => JSON.stringify(a.map((f) => [f.label, f.value])) === JSON.stringify(b.map((f) => [f.label, f.value]));

/** The browser already on this laptop. */
async function launch(headless: boolean) {
  for (const channel of ["chrome", "msedge"]) {
    try {
      // Ctrl+C is handled by the worker, which closes the browser when it is done.
      return await chromium.launch({ channel, headless, handleSIGINT: false, handleSIGTERM: false });
    } catch {}
  }
  throw new Error("Filling in forms needs Google Chrome or Microsoft Edge on this laptop");
}

function asQuestion(field: Field) {
  const label = field.label.slice(0, 450);
  const fits = field.options.length > 0 && field.options.length <= 6 && field.options.every((o) => o.length <= 80);
  const choices = field.options.length && !fits ? `\nChoices: ${field.options.join(", ").slice(0, 130)}` : "";
  return { prompt: label + choices, options: fits ? field.options : [] };
}
