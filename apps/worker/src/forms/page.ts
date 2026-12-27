import type { FilledField, FillFormPayload } from "@applier/shared";
import type { Frame, Locator, Page } from "playwright-core";
import type { Answer } from "./answer.ts";
import { isResumeField, pickOption } from "./match.ts";
import { readForm, soon, type Field, type FormSnapshot } from "./read-form.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const APPLY = /^\s*(apply|apply now|apply here|apply online|apply (for|to) (this|the) (job|role|position|opening)|i'?m interested)\s*$/i;

export interface OpenForm {
  page: Page;
  frame: Frame;
  form: FormSnapshot;
}

export class NoFormError extends Error {}

async function findForm(page: Page): Promise<OpenForm | null> {
  for (const frame of page.frames()) {
    // A frame can go away while it is being read.
    const form = await soon(readForm(frame).catch(() => null), null);
    if (form?.fields.length) return { page, frame, form };
  }
  return null;
}

/** Gets from the job's page to its form, which may be behind an Apply button or in another tab. */
export async function openForm(start: Page, url: string, signal: AbortSignal): Promise<OpenForm> {
  let page = start;
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  for (let step = 0; step < 4; step++) {
    let apply: Locator | null = null;
    for (let wait = 0; wait < 24; wait++) {
      signal.throwIfAborted();
      const found = await findForm(page);
      if (found) {
        // Parts of a form can arrive after the rest.
        await pause(700);
        return (await findForm(page)) ?? found;
      }
      const links = page.locator("a, button, [role=button]").filter({ hasText: APPLY, visible: true });
      if (wait >= 4 && (await links.count().catch(() => 0))) {
        apply = links.first();
        break;
      }
      await pause(500);
    }
    if (await page.locator("input[type=password]").filter({ visible: true }).count()) throw new NoFormError("Their form needs an account on that site first");
    if (!apply) break;
    const popup = page.context().waitForEvent("page", { timeout: 2500 }).catch(() => null);
    await press(apply);
    page = (await popup) ?? page;
    await page.waitForLoadState("domcontentloaded").catch(() => {});
  }
  throw new NoFormError("I couldn't find an application form on the job's page");
}

/** A banner can lie over a button. Pressing it directly then does what a person would after moving the banner. */
export const press = (target: Locator) => target.click({ timeout: 4000 }).catch(() => target.evaluate((e: HTMLElement) => e.click()));

const at = (frame: Frame, field: Field, index?: number) => frame.locator(`[data-applier="${field.key}${index === undefined ? "" : `-${index}`}"]`);
const optionsOf = (frame: Frame) => frame.locator("[role=option]").filter({ visible: true });

/** The choices of a list only exist while it is open. */
export async function readLists(frame: Frame, fields: Field[]) {
  for (const field of fields) {
    if (field.widget !== "list") continue;
    const input = at(frame, field);
    await press(input);
    await optionsOf(frame).first().waitFor({ timeout: 1200 }).catch(() => {});
    field.options = (await optionsOf(frame).allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 400);
    await input.press("Escape").catch(() => {});
  }
}

async function chooseFromList(frame: Frame, field: Field, value: string) {
  const input = at(frame, field);
  await press(input);
  if (!field.options.length) await input.pressSequentially(value.split(",")[0]!, { delay: 25 });
  for (let wait = 0; wait < 14; wait++) {
    const shown = (await optionsOf(frame).allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, " ").trim());
    const wanted = pickOption(shown, value) ?? (field.options.length ? null : (shown.find((o) => o.toLowerCase().startsWith(value.split(",")[0]!.trim().toLowerCase())) ?? null));
    if (wanted) {
      await press(optionsOf(frame).nth(shown.indexOf(wanted)));
      return;
    }
    await pause(300);
  }
  await input.press("Escape").catch(() => {});
}

async function fillField(frame: Frame, field: Field, value: string) {
  switch (field.widget) {
    case "text":
    case "long":
    case "date": {
      const input = at(frame, field);
      await input.fill(value, { timeout: 3000 });
      await input.blur();
      return;
    }
    case "list":
      return chooseFromList(frame, field, value);
    case "select":
      // Set directly, because the real list is often hidden behind a prettier copy that listens for the change.
      return at(frame, field).evaluate((e, wanted) => {
        const select = e as HTMLSelectElement;
        const option = [...select.options].find((o) => o.text.replace(/\s+/g, " ").trim() === wanted);
        if (!option) return;
        select.value = option.value;
        for (const name of ["input", "change"]) select.dispatchEvent(new Event(name, { bubbles: true }));
      }, value);
    case "radio":
    case "buttons":
    case "boxes":
      for (const part of value.split(" | ")) {
        const index = field.options.indexOf(part);
        if (index < 0) continue;
        const option = at(frame, field, index);
        if (field.widget === "buttons") await press(option);
        else if (!(await option.isChecked())) await option.check({ timeout: 2500 }).catch(() => option.evaluate((e: HTMLElement) => e.click()));
      }
      return;
  }
}

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Forms tidy up what is typed, such as spaces in a phone number, so only the letters and digits have to agree. */
export function holds(field: Field, value: string) {
  const [has, want] = [squash(field.value), squash(value)];
  if (field.widget === "boxes") return value.split(" | ").every((part) => has.includes(squash(part)));
  if (field.widget === "list") return has !== "" && (has.includes(want) || want.includes(has) || has.startsWith(squash(value.split(",")[0]!)));
  if (/^\d{7,}$/.test(want)) return has.endsWith(want.slice(-7));
  return has === want;
}

/** The same question after the page redrew itself, when the marks on it are new. */
const same = (a: Field, b: Field) => a.label === b.label && a.widget === b.widget && a.hint === b.hint;

/** The resume goes first: many forms read it and overwrite the other boxes. */
export async function attachResume(open: OpenForm, resume: FillFormPayload["resume"]) {
  const fields = open.form.fields.filter(isResumeField);
  const real = fields.filter((f) => !/auto.?fill|parse/i.test(f.label));
  const field = real.find((f) => f.required) ?? real[0] ?? fields[0];
  if (!field) return false;
  await at(open.frame, field).setInputFiles({ name: resume.filename, mimeType: "application/pdf", buffer: Buffer.from(resume.base64, "base64") });
  await pause(1500);
  await open.page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
  await pause(500);
  // Some sites take the file away from the box once it is uploaded, and show its name instead.
  const isShown = await open.frame.evaluate((name) => document.body.innerText.includes(name) || [...document.querySelectorAll<HTMLInputElement>("input[type=file]")].some((i) => i.files?.[0]?.name === name), resume.filename);
  return isShown && !(await complaints(open.frame)).some((c) => /upload|file|resume|unable to process/i.test(c));
}

/** Fills everything in, reads it back, and tries once more where the page changed it. */
export async function fillAll(open: OpenForm, answers: { field: Field; answer: Answer }[], signal: AbortSignal) {
  let left = answers;
  const failed = new Set<string>();
  for (let round = 0; round < 3 && left.length; round++) {
    let now = (await readForm(open.frame))?.fields ?? [];
    for (const { field, answer } of left) {
      signal.throwIfAborted();
      const current = now.find((f) => same(f, field));
      if (!current || holds(current, answer.value)) continue;
      await fillField(open.frame, { ...current, options: current.options.length ? current.options : field.options }, answer.value).catch(() => {});
      // Choosing one thing can add or remove questions, which renumbers the rest.
      if (current.widget !== "text" && current.widget !== "long") now = (await readForm(open.frame))?.fields ?? now;
    }
    await pause(400);
    now = (await readForm(open.frame))?.fields ?? [];
    left = left.filter(({ field, answer }) => {
      const current = now.find((f) => same(f, field));
      return !current || !holds(current, answer.value);
    });
  }
  for (const { field } of left) failed.add(field.key);
  return failed;
}

/** What the form says right now, to compare with what was approved. */
export const matches = (fields: Field[], approved: FilledField[]) =>
  approved.every(({ label, value }) => {
    const now = fields.filter((f) => f.label.slice(0, 300) === label);
    return !now.length || now.some((f) => f.widget === "file" || holds(f, value));
  });

export async function tickStatements(frame: Frame, fields: Field[], agreed: string[]) {
  for (const field of fields) {
    if (field.widget !== "tick" || field.value || !agreed.includes(field.label.slice(0, 600))) continue;
    const box = at(frame, field);
    await box.check({ timeout: 2500 }).catch(() => box.evaluate((e: HTMLElement) => e.click()));
  }
}

export const pressSubmit = (frame: Frame) => press(frame.locator("[data-applier-submit]").first());

const RECEIVED = /thank(s| you)( very much| so much)? for (applying|your (job )?(application|submission))|(application|candidature)( has been| was| is|)( successfully)? (submitted|received|sent)|successfully (applied|submitted)|(received|got) your application|you('ve| have) (successfully )?applied|applied successfully/i;
const NOT_RECEIVED = /(not|n't|unable|failed|error|could not|cannot|before).{0,60}$/i;

/** The site's own words that it has the application, or null. */
export function proofIn(text: string, before: string) {
  for (const line of text.split("\n").map((l) => l.replace(/\s+/g, " ").trim())) {
    const found = line.match(RECEIVED);
    if (found && !NOT_RECEIVED.test(line.slice(0, found.index)) && !before.includes(line)) return line.slice(0, 280);
  }
  return null;
}

export async function textOf(page: Page) {
  const parts = await Promise.all(page.frames().map((f) => soon(f.evaluate(() => document.body?.innerText ?? "").catch(() => ""), "", 1500)));
  return parts.map((p) => p.replace(/[^\S\n]+/g, " ")).join("\n");
}

/** What a form says about answers it did not accept. */
export async function complaints(frame: Frame) {
  return frame
    .evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[role=alert], [class*="error" i], [class*="invalid" i], [id*="error" i]')]
        .filter((e) => e.getBoundingClientRect().height > 1 && getComputedStyle(e).visibility !== "hidden" && !e.querySelector("input, select, textarea"))
        .map((e) => e.innerText.replace(/\s+/g, " ").trim())
        .filter((t) => t.length > 3 && t.length < 200),
    )
    .then((all) => [...new Set(all)].slice(0, 5))
    .catch(() => []);
}
