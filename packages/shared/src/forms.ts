/** Filling in a company's own application form, and what the person is shown before it is sent. */
import { z } from "zod";
import { formAnswer } from "./kit.ts";
import { optionalText, webUrl } from "./schemas.ts";

const cut = (max: number) => z.string().transform((text) => text.slice(0, max));

/** Where a value came from: their profile, an answer they gave, or text written for this form. */
export const filledField = z.object({ label: cut(300), value: cut(4000), by: z.enum(["profile", "you", "written"]) });
export type FilledField = z.infer<typeof filledField>;

/** The form as it stands, before anything is sent. */
export const formReview = z.object({
  host: z.string().max(200),
  fields: z.array(filledField).max(120),
  /** Optional questions nobody has an answer for. */
  blank: z.array(cut(300)).max(80),
  /** Statements that approving also agrees to. They stay unticked until then. */
  agrees: z.array(cut(600)).max(12),
  /** What only the person can do, in the window on their laptop. While there is any, it cannot be approved from here. */
  todo: z.array(cut(400)).max(30),
});
export type FormReview = z.infer<typeof formReview>;

export const fillFormPayload = z.object({
  targetId: z.string(),
  companyName: z.string(),
  roleTitle: z.string(),
  url: webUrl,
  /** The company's own sites. A form anywhere else, other than on a known job board, is not filled in unasked. */
  companyUrls: z.array(z.string()),
  /** A host the person said is fine. */
  trustedHost: z.string().nullable(),
  /** Goes into the form and never to Claude. */
  contact: z.object({
    fullName: z.string(),
    email: z.string(),
    phone: z.string().nullable(),
    location: z.string().nullable(),
    linkedin: z.string().nullable(),
    github: z.string().nullable(),
    website: z.string().nullable(),
    x: z.string().nullable(),
  }),
  resume: z.object({ filename: z.string(), base64: z.string() }),
  coverNote: z.string(),
  prepared: z.array(formAnswer),
});

export const fillFormResult = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("filled"), review: formReview }),
  z.object({
    outcome: z.literal("stopped"),
    reason: z.string().max(400),
    /** Set when the only problem is that the form is on a site nobody vouched for. */
    unknownHost: optionalText(200),
  }),
]);
export type FillFormResult = z.infer<typeof fillFormResult>;

export const submitFormResult = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("submitted"), proof: cut(300) }),
  /** Not sent: the form no longer says what was approved, or the site wants something from the person. */
  z.object({ outcome: z.literal("not_sent"), reason: z.string().max(400), review: formReview }),
  /** The button was pressed and the site never said it worked. Trying again could apply twice. */
  z.object({ outcome: z.literal("unconfirmed"), note: z.string().max(400) }),
]);
export type SubmitFormResult = z.infer<typeof submitFormResult>;

export type FormState =
  | { state: "asking" }
  | { state: "review"; review: FormReview; note: string | null }
  | { state: "stopped"; reason: string; unknownHost: string | null }
  | { state: "unconfirmed"; note: string }
  | { state: "submitted"; proof: string; at: string };

const JOB_BOARDS = [
  "greenhouse.io", "lever.co", "ashbyhq.com", "keka.com", "workable.com", "smartrecruiters.com", "recruitee.com", "teamtailor.com",
  "breezy.hr", "bamboohr.com", "zohorecruit.com", "zohorecruit.in", "freshteam.com", "darwinbox.in", "darwinbox.com", "personio.com",
  "personio.de", "jobvite.com", "rippling.com",
];

const under = (host: string, base: string) => host === base || host.endsWith(`.${base}`);

/** The posting's address came from a web search, so a form elsewhere waits for the person before it gets their details. */
export function isExpectedHost(host: string, companyUrls: string[], trustedHost: string | null) {
  if (host === trustedHost || JOB_BOARDS.some((board) => under(host, board))) return true;
  return companyUrls.some((url) => URL.canParse(url) && under(host, new URL(url).hostname.replace(/^www\./, "")));
}

/** The same question, however it is punctuated or marked as required. */
export const questionKey = (label: string) =>
  label
    .split("\n")[0]!
    .toLowerCase()
    .replace(/\((required|optional)\)/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
