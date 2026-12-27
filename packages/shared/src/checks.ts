/**
 * Checks on drafted text that do not rely on a model's opinion of its own work: nothing invented, nothing that
 * reads as machine-written, nothing too long for where it goes.
 */
import type { ApplicationDraft, Fact, MessageKind, TailoredResume } from "./kit.ts";
import { mentions, roles } from "./roles.ts";

// --- Invented facts --------------------------------------------------------

const NUMBER = /\d[\d,]*(?:\.\d+)?\s?(?:[kmb]\b|%|x\b|\+)?/gi;
const canonical = (n: string) => n.toLowerCase().replace(/[,\s+]/g, "");

/** Numbers in the text that none of the sources contain. Meeting lengths are requests, not claims. */
export function unsupportedNumbers(text: string, sources: string) {
  const known = new Set((sources.match(NUMBER) ?? []).map(canonical));
  const claims = text.replace(/\b\d+[- ]?(?:min(?:ute)?s?)\b/gi, "").replace(/https?:\/\/\S+/g, "").match(NUMBER) ?? [];
  return [...new Set(claims.map((n) => n.trim()))].filter((n) => {
    const bare = canonical(n);
    return !known.has(bare) && !known.has(bare.replace(/%|x$/, ""));
  });
}

const KNOWN_TERMS = [...new Set<string>(roles.flatMap((role) => [...role.signals]))].filter((term) => term.length > 1 && term !== "r");
const flatten = (text: string) => text.toLowerCase().replace(/\.js\b/g, "").replace(/[\s-]+/g, " ");

/** Technologies the text mentions that the sources do not. `extra` adds the company's own stack to the known list. */
export function unsupportedTerms(text: string, sources: string, extra: string[] = []) {
  const [said, known] = [flatten(text), flatten(sources)];
  return [...new Set([...KNOWN_TERMS, ...extra.map((term) => term.toLowerCase())])].filter((term) => {
    const plain = flatten(term);
    return mentions(said, plain) && !mentions(known, plain) && !mentions(known, `${plain}s`);
  });
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
/** Job titles, employers and dates must be made only of words the resume already uses. */
const isFromSources = (text: string, sources: Set<string>) => words(text).every((word) => sources.has(word));

const opening = (text: string) => {
  const plain = text.replace(/^- /, "");
  return plain.length > 80 ? `${plain.slice(0, plain.lastIndexOf(" ", 80))}…` : plain;
};

export interface CheckedResume {
  resume: TailoredResume;
  flags: string[];
}

/** Puts back the person's own wording wherever a reworded line claims something their resume does not say. */
export function guardResume(resume: TailoredResume, facts: Fact[], links: string[]): CheckedResume {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const everything = facts.map((f) => f.text).join("\n");
  const known = new Set(words(everything));
  const flags: string[] = [];
  const originals = (ids: string[]) => ids.flatMap((id) => byId.get(id)?.text ?? []);
  const isSupported = (text: string, ids: string[]) => {
    const own = originals(ids);
    return own.length > 0 && !unsupportedNumbers(text, own.join("\n")).length && !unsupportedTerms(text, everything).length;
  };

  const sections = resume.sections.map((section) => ({
    ...section,
    entries: section.entries.flatMap((entry) => {
      if (!isFromSources(`${entry.title} ${entry.subtitle ?? ""}`, known)) {
        flags.push(`Left out "${entry.title}": your resume doesn't have it under that name.`);
        return [];
      }
      const bullets = entry.bullets.flatMap((bullet) => {
        if (isSupported(bullet.text, bullet.from)) return [bullet];
        const [original] = originals(bullet.from);
        if (original) flags.push(`Kept your own wording for "${opening(original)}": the new version claimed more than it says.`);
        return original ? [{ text: original.replace(/^- /, ""), from: bullet.from.slice(0, 1) }] : [];
      });
      return [
        {
          ...entry,
          bullets,
          dates: entry.dates && isFromSources(entry.dates, known) ? entry.dates : null,
          place: entry.place && isFromSources(entry.place, known) ? entry.place : null,
          link: entry.link && links.includes(entry.link) ? entry.link : null,
        },
      ];
    }),
    lines: section.lines.flatMap((item) => {
      // A skills list is trimmed item by item, so one invented skill does not cost the whole line.
      const kept = item.text.split(/,\s*/).filter((part) => isFromSources(part, known) && !unsupportedTerms(part, everything).length);
      return kept.length ? [{ ...item, text: kept.join(", ") }] : [];
    }),
  }));
  return { resume: { sections: sections.filter((s) => s.entries.length || s.lines.length) }, flags };
}

// --- Sounding like a machine -----------------------------------------------

const TELLS: [RegExp, string][] = [
  [/\s[—–]\s|—/, "uses a dash to join sentences"],
  [/\*\*|^#+ |^\s*[-•] /m, "has formatting marks or bullets"],
  [/\[(your|name|company|insert|role)[^\]]*\]|\{\{|\bXYZ\b/i, "has a blank left to fill in"],
  [/hope this (email|message|note) finds you/i, 'opens with "hope this finds you well"'],
  [/\bI(?: am|'m) (?:writing|reaching out) to\b/i, 'says "I am writing to"'],
  [/\b(?:deeply |truly |incredibly )?passionate about\b/i, 'says "passionate about"'],
  [/\b(?:excited|thrilled|delighted|eager) (?:to|about|by)\b/i, "announces excitement"],
  [/\b(?:leverag|utili[sz]|delv|spearhead|synerg|seamless|cutting-edge|game-?chang|tapestry|testament|underscor|holistic)\w*/i, "uses a stock word"],
  [/\b(?:resonat|align)\w* (?:deeply |perfectly |closely |strongly )?with (?:me|my)\b/i, 'says something "resonates" or "aligns"'],
  [/\b(?:perfect|great|ideal|strong) fit\b/i, "calls the person a great fit"],
  [/\bnot (?:just|only|merely)\b.{1,80}\bbut\b/i, 'uses "not just X but Y"'],
  [/\b(?:Furthermore|Moreover|Additionally|In conclusion)\b/, "uses an essay connector"],
  [/\bmeaningful (?:impact|contribution)|\bopportunity to contribute\b/i, "uses a cover-letter cliché"],
  [/!.*!/s, "has several exclamation marks"],
];
export const machineTells = (text: string) => TELLS.filter(([pattern]) => pattern.test(text)).map(([, reason]) => reason);

// --- Length ----------------------------------------------------------------

/** LinkedIn cuts notes on free accounts at 200 characters. */
export const LINKEDIN_NOTE_MAX = 200;
export const X_MAX = 280;
const MAX_WORDS: Partial<Record<MessageKind | "cover_note" | "answer", number>> = {
  email: 150,
  email_followup: 70,
  linkedin_applied: 95,
  linkedin_open: 95,
  cover_note: 230,
};

export type TextKind = MessageKind | "cover_note" | "answer";
export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

function tooLong(kind: TextKind, text: string) {
  const limit = kind === "linkedin_note" ? LINKEDIN_NOTE_MAX : kind === "x" ? X_MAX : null;
  if (limit) return text.length > limit ? `is ${text.length} characters, over the limit of ${limit}` : null;
  const max = MAX_WORDS[kind];
  return max && wordCount(text) > max ? `is ${wordCount(text)} words, over ${max}` : null;
}

export interface TextCheck {
  /** Facts about the person: the only things they may claim to have done. */
  person: string;
  /** Anything true the text may also mention, such as the posting and the research. */
  background: string;
}

export function checkText(kind: TextKind, text: string, { person, background }: TextCheck) {
  const problems = machineTells(text);
  const long = tooLong(kind, text);
  if (long) problems.unshift(long);
  const numbers = unsupportedNumbers(text, `${person}\n${background}`);
  if (numbers.length) problems.push(`has numbers that aren't in your profile or the research: ${numbers.join(", ")}`);
  const terms = unsupportedTerms(text, `${person}\n${background}`);
  if (terms.length) problems.push(`mentions things that aren't in your profile or the research: ${terms.join(", ")}`);
  return problems;
}

/** Every bullet that no longer reads as it did, next to the original. */
export function resumeChanges(resume: ApplicationDraft["resume"], facts: Fact[]) {
  const byId = new Map(facts.map((f) => [f.id, f.text.replace(/^- /, "")]));
  const bullets = resume.sections.flatMap((s) => s.entries.flatMap((e) => e.bullets.map((b) => ({ ...b, entry: e.title }))));
  const same = (a: string, b: string) => words(a).join(" ") === words(b).join(" ");
  const reworded = bullets
    .map((b) => ({ entry: b.entry, now: b.text, before: b.from.flatMap((id) => byId.get(id) ?? []).join(" ") }))
    .filter((b) => b.before && !same(b.now, b.before));
  const used = new Set(bullets.flatMap((b) => b.from));
  const shown = words(JSON.stringify(resume)).join(" ");
  const leftOut = facts.filter((f) => f.text.startsWith("- ") && !used.has(f.id) && !shown.includes(words(f.text).join(" "))).map((f) => f.text.slice(2));
  return { reworded, leftOut };
}
