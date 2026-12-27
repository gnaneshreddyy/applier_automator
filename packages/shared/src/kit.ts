/** What gets written for one company: a tailored resume, answers for its form, and messages to people there. */
import { z } from "zod";
import { optionalText, webUrl } from "./schemas.ts";

const line = (max: number) => z.string().trim().min(1).max(max);

/** One line of the person's own history. Everything written about them has to point back to these. */
export const fact = z.object({ id: z.string(), section: z.string(), text: z.string() });
export type Fact = z.infer<typeof fact>;

export const formQuestion = z.object({ label: line(1000), required: z.boolean(), options: z.array(z.string()).max(60) });
export type FormQuestion = z.infer<typeof formQuestion>;

/** The job as the company published it. */
export const posting = z.object({
  title: line(200),
  url: webUrl,
  location: optionalText(200),
  text: z.string().max(20_000),
  questions: z.array(formQuestion).max(40),
});
export type Posting = z.infer<typeof posting>;

const from = z.array(z.string()).max(6);
export const resumeBullet = z.object({ text: line(420), from });
export const resumeEntry = z.object({
  title: line(160),
  subtitle: optionalText(160),
  dates: optionalText(60),
  place: optionalText(100),
  link: webUrl.nullable(),
  bullets: z.array(resumeBullet).max(6),
});
export const resumeSection = z.object({
  title: line(40),
  entries: z.array(resumeEntry).max(8),
  /** For sections without entries, such as skills: "Languages" and "Java, Python". */
  lines: z.array(z.object({ label: optionalText(60), text: line(420), from })).max(10),
});
export const tailoredResume = z.object({ sections: z.array(resumeSection).min(1).max(7) });
export type TailoredResume = z.infer<typeof tailoredResume>;

export const formAnswer = z.object({
  question: line(1000),
  /** Null when only the person can answer it. */
  answer: optionalText(3000),
  onForm: z.boolean(),
});
export type FormAnswer = z.infer<typeof formAnswer>;

export const applicationDraft = z.object({
  requirements: z.array(z.object({ need: line(240), have: z.enum(["yes", "partly", "no"]), because: optionalText(300) })).max(14),
  resume: tailoredResume,
  coverNote: line(2500),
  answers: z.array(formAnswer).max(24),
});
export type ApplicationDraft = z.infer<typeof applicationDraft>;

export const applicationResult = applicationDraft.extend({
  posting: posting.nullable(),
  /** Things the checks noticed and could not settle, for the person to look at. */
  flags: z.array(z.string().max(400)).max(30),
});
export type ApplicationResult = z.infer<typeof applicationResult>;

export const messageKinds = ["email", "email_followup", "linkedin_note", "linkedin_applied", "linkedin_open", "x"] as const;
export type MessageKind = (typeof messageKinds)[number];

export const draftedMessage = z.object({
  contactId: z.string(),
  kind: z.enum(messageKinds),
  subject: optionalText(150),
  body: line(4000),
  flags: z.array(z.string().max(400)).max(10),
});
export type DraftedMessage = z.infer<typeof draftedMessage>;
export const outreachResult = z.object({ messages: z.array(draftedMessage).max(60) });
export type OutreachResult = z.infer<typeof outreachResult>;

export const emailPatterns = ["first.last", "first", "firstlast", "flast", "f.last", "firstl", "first_last", "last"] as const;
export type EmailPattern = (typeof emailPatterns)[number];

/** A likely work address from how the company writes them. Null when the name does not split cleanly. */
export function likelyEmail(name: string, pattern: EmailPattern, domain: string) {
  const parts = name
    .normalize("NFKD")
    .replace(/[^\p{L}\s-]/gu, "")
    .toLowerCase()
    .trim()
    .split(/\s+/);
  const [first, last] = [parts[0], parts.at(-1)];
  const usable = (part?: string): part is string => Boolean(part && /^[a-z-]{2,}$/.test(part));
  if (parts.length < 2 || !usable(first) || !usable(last)) return null;
  const local: Record<EmailPattern, string> = {
    "first.last": `${first}.${last}`,
    first,
    firstlast: first + last,
    flast: first[0] + last,
    "f.last": `${first[0]}.${last}`,
    firstl: first + last[0],
    first_last: `${first}_${last}`,
    last,
  };
  return `${local[pattern]}@${domain.toLowerCase()}`;
}
