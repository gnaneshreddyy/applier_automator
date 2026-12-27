import type { FillFormPayload } from "@applier/shared";
import type { Field } from "./read-form.ts";

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}+]+/gu, " ")
    .trim();

/** The choice that means what was wanted, or null. Never a guess between two that fit equally well. */
export function pickOption(options: string[], wanted: string): string | null {
  const want = plain(wanted);
  if (!want) return null;
  const exact = options.find((o) => plain(o) === want);
  if (exact) return exact;
  for (const fits of [(o: string) => o.startsWith(`${want} `), (o: string) => want.startsWith(`${o} `)]) {
    const found = options.filter((o) => plain(o) && fits(plain(o)));
    if (found.length === 1) return found[0]!;
    if (found.length > 1) return null;
  }
  return null;
}

/** "+91 98765 43210" as the code and the rest. Codes are one to three digits, so a list of them settles where to split. */
export function splitPhone(phone: string, codes: string[] = []) {
  const digits = phone.replace(/\D/g, "");
  if (!phone.trim().startsWith("+")) return { code: null, rest: digits };
  const listed = codes.map((c) => c.match(/\+\s?([\d-]+)/)?.[1]?.replace(/\D/g, "")).filter((c) => c !== undefined);
  const code = listed.filter((c) => c && digits.startsWith(c)).sort((a, b) => b.length - a.length)[0] ?? phone.trim().match(/^\+(\d{1,3})[\s-]/)?.[1] ?? null;
  return { code, rest: code ? digits.slice(code.length) : digits };
}

const isCodeList = (f: Field) => f.options.filter((o) => /\+\s?\d/.test(o)).length > 20;

/** What the profile answers by itself. Undefined when the question is something else. */
export function fromProfile(field: Field, { contact, coverNote }: Pick<FillFormPayload, "contact" | "coverNote">, all: Field[]): string | null | undefined {
  const label = plain(field.label).replace(/\b(your|required|optional|enter|url|link|profile|address|number)\b/g, " ").replace(/\s+/g, " ").trim();
  const [first = "", ...rest] = contact.fullName.trim().split(/\s+/);
  const last = rest.join(" ");
  if (isCodeList(field)) {
    const { code } = splitPhone(contact.phone ?? "", field.options);
    return (code && field.options.find((o) => o.match(/\+\s?([\d-]+)/)?.[1]?.replace(/\D/g, "") === code && !/minor|vatican|guernsey|jersey|isle|kazakh/i.test(o))) || null;
  }
  if (!["text", "long", "list"].includes(field.widget)) return undefined;
  if (/^(first|given|legal first|preferred|preferred first) name$/.test(label)) return first;
  if (/^middle name$/.test(label)) return null;
  if (/^(last|family|sur|legal last) ?name$/.test(label)) return last || null;
  if (/^(full |legal |full legal |candidate )?name$/.test(label)) return contact.fullName;
  if (/^(e ?mail|confirm e ?mail|personal e ?mail|work e ?mail)( id)?$/.test(label)) return contact.email;
  if (/^(mobile|phone|contact|telephone|cell)( (mobile|phone|no))?$/.test(label)) {
    if (!contact.phone) return null;
    const codes = all.find(isCodeList);
    return codes ? splitPhone(contact.phone, codes.options).rest : contact.phone;
  }
  if (/^linked ?in\b.{0,12}$/.test(label)) return contact.linkedin;
  if (/^git ?hub\b.{0,12}$/.test(label)) return contact.github;
  if (/^(x|twitter|x twitter|twitter x)( handle)?$/.test(label)) return contact.x;
  if (/^(personal )?(portfolio|website|web ?site|portfolio website|website portfolio|personal website|other website)$/.test(label)) return contact.website;
  if (/^(current )?(location|city|current city|location city)$/.test(label)) return contact.location;
  if (field.widget === "long" && /^cover (letter|note)$/.test(label)) return coverNote;
  return undefined;
}

/** Facts about someone's life or legal position. Only their own words may answer these. */
export const isPersonal = (label: string) =>
  /visa|sponsor|authori[sz]|right to work|salary|compensation|\bctc\b|stipend|\bpay\b|notice period|relocat|relative|family|criminal|convict|disab|veteran|gender|\bsex\b|\brace\b|ethnic|hispanic|religio|sexual|pronoun|birth|\bage\b|years old|national|citizen|consent|agree|acknowledge|certify|confirm|previously (worked|applied|been)|worked (at|for)|referr|non.?compete|restrict|start date|join|availab|marital|caste/i.test(label);

/** The question with its choices, since "SMS" may only say "I consent" in the answers. */
export const wording = (field: Field) => [field.label, ...(field.options.length <= 8 ? field.options : [])].join(" ");

/** Agreeing to be contacted or to share something. Some sites record these the moment they are chosen. */
export const isPermission = (field: Field) => field.widget !== "tick" && /consent|opt.?in|i agree|sms|text messag|whatsapp/i.test(wording(field));

/** Never typed in by a program, whoever asks. */
export const isSecret = (label: string) => /password|passcode|\bpin\b|\botp\b|passport|aadha|\bpan\b.{0,8}(card|number|no)|social security|\bssn\b|national id|bank|\bifsc\b|card number|\bcvv\b/i.test(label);

/** Not a question a person would recognise: the page's own name for a small part of another one, or a box that turns words into tags. */
export const isUnclear = (field: Field) => /^[\w-]+([.[][\w\]-]*)+$/.test(field.label) || /^add (a )?(new )?(skill|tag)/i.test(field.hint.split(" ").slice(-3).join(" "));

/** Asked for statistics. Left alone when optional. */
export const isDemographic = (label: string) => /gender|\bsex\b|\brace\b|ethnic|hispanic|veteran|disab|sexual|pronoun|religio|caste|marital/i.test(label);

export const isStatement = (field: Field) => field.widget === "tick" && (field.required || /agree|consent|privacy|terms|acknowledge|certify|accept|confirm/i.test(field.label)) && !/newsletter|marketing|future (jobs|opportunit|roles)|sms|whatsapp/i.test(field.label);

export const isResumeField = (field: Field) => field.widget === "file" && /resume|résumé|\bcv\b|curriculum/i.test(`${field.label} ${field.hint}`);
