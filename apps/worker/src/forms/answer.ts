import { questionKey, type FilledField, type FillFormPayload } from "@applier/shared";
import { z } from "zod";
import type { Claude } from "../claude.ts";
import { everythingAbout, polish, VOICE, type Piece } from "../jobs/polish.ts";
import type { RunOptions } from "../jobs/run-options.ts";
import { fromProfile, isDemographic, isPermission, isPersonal, isResumeField, isSecret, isStatement, isUnclear, pickOption, wording } from "./match.ts";
import type { Field } from "./read-form.ts";

export interface Answer {
  value: string;
  by: FilledField["by"];
}
export interface Decided {
  answers: Map<string, Answer>;
  /** Required, and nobody but the person knows. */
  ask: Field[];
  /** Required, but not something to type in for them. */
  byHand: Field[];
}

const INSTRUCTIONS = `
You are answering the remaining questions on one job application form for one person. Every answer has to be true.

The input is JSON: "fields" are the questions, each with an id, and the choices when there are any. "person",
"facts" (their real history), "saved" (answers they gave before, with ids), "prepared" (text already written for
this company), "company", "role" and "research" are what you know.

For every field give:
- answer: the answer, or null when the input does not settle it. For a field with "options", copy one option
  exactly, or several separated by " | " when "many" is true. Never pick the closest option when none is right.
- source: the id of the saved answer it comes from, or "workAuthorization", "compensation", "availability",
  "location" or "targetLocations" when it follows from that part of "person", or "facts" or "written" otherwise.

Null is a good answer. Use it for anything about their legal status, pay, health, family, identity, past dealings
with the company, consent, or dates, unless a saved answer or the profile says it outright. Never guess.
Questions that want a few sentences: answer what is asked, specifically, in 60 to 150 words unless it says
otherwise. If a prepared answer fits, use it. Short factual questions get a few words, not a sentence.

${VOICE}
`.trim();

const replies = z.object({ answers: z.array(z.object({ id: z.string(), answer: z.string().nullable(), source: z.string().nullable() })) });

/** Settles every field from what is known, in order of how sure it is: the profile, their own answers, then Claude. */
export async function decide(claude: Claude, fields: Field[], payload: FillFormPayload, options: RunOptions): Promise<Decided> {
  const { person, answers: given, prepared } = payload;
  const own = new Map([...person.savedAnswers, ...given].map((a) => [questionKey(a.question), a.answer]));
  const written = new Map(prepared.filter((a) => a.answer).map((a) => [questionKey(a.question), a.answer!]));
  const decided: Decided = { answers: new Map(), ask: [], byHand: [] };
  const open: Field[] = [];

  for (const field of fields) {
    if (field.widget === "file") {
      if (!isResumeField(field) && field.required) decided.byHand.push(field);
      continue;
    }
    if (isStatement(field) || field.widget === "tick") continue;
    // Chosen from a calendar that does not take typing.
    if (isSecret(field.label) || (field.hint.startsWith("[read-only]") && field.widget === "text")) {
      if (field.required) decided.byHand.push(field);
      continue;
    }
    if (!field.required && (isUnclear(field) || field.hint.startsWith("[read-only]"))) continue;
    const key = questionKey(field.label);
    const theirs = own.get(key);
    if (theirs !== undefined) {
      const value = settle(field, theirs);
      // They answered, and the form has no such choice. Asking the same thing again would not help.
      if (value) decided.answers.set(field.key, { value, by: "you" });
      else if (field.required) decided.byHand.push(field);
      continue;
    }
    if (isPermission(field)) {
      if (field.required) decided.ask.push(field);
      continue;
    }
    const known = fromProfile(field, payload, fields);
    if (known) {
      decided.answers.set(field.key, { value: known, by: "profile" });
      continue;
    }
    if (known === null) {
      if (field.required) decided.ask.push(field);
      continue;
    }
    const ready = written.get(key);
    const value = ready && !isPersonal(wording(field)) ? settle(field, ready) : null;
    if (value) decided.answers.set(field.key, { value, by: "written" });
    else if (field.required || !isDemographic(field.label)) open.push(field);
  }

  if (open.length) {
    options.onActivity(`Answering ${open.length} more question${open.length === 1 ? "" : "s"} on the form`);
    const saved = person.savedAnswers.map((a, index) => ({ id: `s${index + 1}`, ...a }));
    const { savedAnswers: _, ...rest } = person;
    const { answers } = await claude.ask({
      instructions: INSTRUCTIONS,
      input: {
        fields: open.map((f) => ({ id: f.key, question: f.label, hint: f.hint, required: f.required, many: f.widget === "boxes", options: f.options.length > 80 ? ["(a long list; give the plain name)"] : f.options })),
        today: new Date().toDateString(),
        company: payload.companyName,
        role: payload.roleTitle,
        person: { ...rest, location: payload.contact.location },
        saved,
        facts: payload.facts,
        prepared,
        research: payload.research,
      },
      schema: replies,
      timeoutMs: 10 * 60_000,
      ...options,
    });
    const found: { field: Field; value: string; by: FilledField["by"] }[] = [];
    for (const field of open) {
      const reply = answers.find((a) => a.id === field.key);
      const value = reply?.answer && isSupported(field, reply.source, payload, saved) ? settle(field, reply.answer) : null;
      if (value) found.push({ field, value, by: saved.some((s) => s.id === reply!.source) ? "you" : "written" });
      else if (field.required) decided.ask.push(field);
    }
    const pieces: Piece[] = found.filter((f) => f.by === "written" && f.value.length > 80 && !f.field.options.length).map((f) => ({ id: f.field.key, kind: "answer", text: f.value }));
    const check = { person: everythingAbout(person, payload.facts), background: [JSON.stringify(payload.research), payload.roleTitle, JSON.stringify(person.savedAnswers)].join("\n") };
    const polished = pieces.length ? await polish(claude, pieces, check, [...person.ownEdits, person.writingSamples].filter((t): t is string => Boolean(t)), options) : null;
    for (const { field, value, by } of found) {
      decided.answers.set(field.key, { value: pieces.some((p) => p.id === field.key) ? polished!.textOf(field.key) : value, by });
    }
  }
  return decided;
}

/** An answer about their life has to come from something they said, whatever Claude makes of it. */
export function isSupported(field: Field, source: string | null, { person, contact }: Pick<FillFormPayload, "person" | "contact">, saved: { id: string }[]) {
  if (!isPersonal(wording(field))) return true;
  if (saved.some((s) => s.id === source)) return true;
  switch (source) {
    case "workAuthorization":
      return Boolean(person.workAuthorization) && /visa|sponsor|authori[sz]|right to work|national|citizen/i.test(field.label);
    case "compensation":
      return Boolean(person.compensation) && /expect|desired|salary|compensation|stipend|\bpay\b/i.test(field.label) && !/current|last drawn/i.test(field.label);
    case "availability":
      return Boolean(person.availability) && /start|join|availab|notice/i.test(field.label);
    case "location":
      return Boolean(contact.location) && !/citizen|national/i.test(field.label);
    case "targetLocations":
      return Boolean(person.targetLocations) && /relocat/i.test(field.label);
    default:
      return false;
  }
}

/** The answer in a form this field accepts, or null. */
export function settle(field: Field, answer: string): string | null {
  const value = answer.trim();
  if (!value) return null;
  if (field.widget === "boxes") {
    const wanted = value.split(field.options.some((o) => o.includes(",")) ? "|" : /[|,]/).map((part) => pickOption(field.options, part));
    return wanted.every((o) => o !== null) ? wanted.join(" | ") : null;
  }
  if (field.options.length) return pickOption(field.options, value);
  if (field.widget === "date") {
    const iso = value.match(/^\d{4}-\d{2}-\d{2}$/)?.[0];
    const day = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    // Day first, as written in India. The person sees the result before anything is sent.
    return iso ?? (day && Number(day[2]) <= 12 ? `${day[3]}-${day[2]!.padStart(2, "0")}-${day[1]!.padStart(2, "0")}` : null);
  }
  if (field.widget === "text" && field.hint.startsWith("[number]")) return value.replace(/(\d),(?=\d)/g, "$1").match(/\d+(\.\d+)?/)?.[0] ?? null;
  return value;
}
