/**
 * The contract between the hosted hub and the worker on someone's laptop.
 * Both sides import this file, so a change here is type-checked on both ends.
 */
import { z } from "zod";
import { filledField, fillFormPayload, fillFormResult, submitFormResult } from "./forms.ts";
import { applicationResult, emailPatterns, fact, outreachResult } from "./kit.ts";
import { optionalText, webUrl } from "./schemas.ts";

export const PROTOCOL_VERSION = 3;

/** How long a claimed job belongs to a worker without a heartbeat. */
export const LEASE_MS = 3 * 60_000;
export const HEARTBEAT_MS = 45_000;

export const atsKinds = [
  "greenhouse",
  "lever",
  "ashby",
  "workable",
  "smartrecruiters",
  "workday",
  "other",
  "none",
] as const;
export type AtsKind = (typeof atsKinds)[number];

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

export const answeredQuestion = z.object({ question: z.string(), answer: z.string() });

export const findCareersPayload = z.object({
  companyName: z.string(),
  roleHint: z.string().nullable(),
  instructions: z.string().nullable(),
  /** The message exactly as the person typed it; the quick parse can be wrong. */
  rawText: z.string(),
  /** Known from an earlier run, which settles which company is meant. */
  website: z.string().nullable().default(null),
  /** Answers to questions this job asked on an earlier run. */
  answers: z.array(answeredQuestion).default([]),
});
export type FindCareersPayload = z.infer<typeof findCareersPayload>;

export const findCareersResult = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("found"),
    companyName: z.string().trim().min(1).max(120),
    roleHint: optionalText(160),
    instructions: optionalText(2000),
    website: webUrl.nullable(),
    careersUrl: webUrl,
    ats: z.enum(atsKinds),
    openings: z.enum(["open", "none", "unknown"]),
    summary: z.string().trim().max(600),
  }),
  z.object({ outcome: z.literal("not_found"), reason: z.string().trim().max(600) }),
]);
export type FindCareersResult = z.infer<typeof findCareersResult>;

/** The parts of a profile that help judge fit. Contact details are deliberately left out. */
export const personContext = z.object({
  about: z.string().nullable(),
  education: z.string().nullable(),
  skills: z.string().nullable(),
  /** In order of preference, with the other names companies use for each. */
  targetRoles: z.array(z.object({ role: z.string(), alsoCalled: z.array(z.string()) })),
  targetLevels: z.array(z.string()),
  targetLocations: z.string().nullable(),
  workAuthorization: z.string().nullable(),
});
export type PersonContext = z.infer<typeof personContext>;

export const researchPayload = z.object({
  companyName: z.string(),
  roleHint: z.string().nullable(),
  instructions: z.string().nullable(),
  website: z.string().nullable(),
  careersUrl: z.string(),
  person: personContext,
  answers: z.array(answeredQuestion).default([]),
});
export type ResearchPayload = z.infer<typeof researchPayload>;

const line = (max: number) => z.string().trim().min(1).max(max);

/** Everything a later step (resume, form answers, cold email, LinkedIn note) draws on. Facts carry a source. */
export const research = z.object({
  overview: line(2500),
  snapshot: optionalText(400),
  hiring: optionalText(2000),
  recent: z.array(z.object({ what: line(500), when: optionalText(60), source: webUrl })).max(10),
  stack: z.array(z.object({ name: line(80), source: webUrl })).max(24),
  roles: z
    .array(
      z.object({
        title: line(200),
        location: optionalText(160),
        url: webUrl,
        fit: z.enum(["strong", "possible", "weak"]),
        why: line(800),
        gaps: optionalText(600),
      }),
    )
    .max(10),
  people: z
    .array(
      z.object({
        name: line(120),
        title: line(200),
        why: line(500),
        profile: webUrl.nullable(),
        source: webUrl,
        /** Only an address they or the company published for work. Research saved before this existed lacks it. */
        email: optionalText(200),
      }),
    )
    .max(12),
  /** How the company writes work addresses, when a published one shows it. */
  emailFormat: z
    .object({ pattern: z.enum(emailPatterns), domain: line(120), source: webUrl })
    .nullish()
    .transform((value) => value ?? null),
  angles: z.array(line(600)).max(8),
  concerns: z.array(line(500)).max(6),
});
export type Research = z.infer<typeof research>;

/** The role being applied for: one of the roles the research found. */
export const chosenRole = research.shape.roles.element;
export type ChosenRole = z.infer<typeof chosenRole>;

/** What the writing steps know about the person. Email and phone are left out: the resume's header is added by the hub. */
export const writerContext = personContext.extend({
  name: z.string(),
  links: z.array(z.string()),
  availability: z.string().nullable(),
  compensation: z.string().nullable(),
  writingSamples: z.string().nullable(),
  /** Messages they rewrote before sending, which show their voice better than anything else. */
  ownEdits: z.array(z.string()),
  savedAnswers: z.array(answeredQuestion),
});
export type WriterContext = z.infer<typeof writerContext>;

export const writeApplicationPayload = z.object({
  companyName: z.string(),
  instructions: z.string().nullable(),
  role: chosenRole,
  research,
  person: writerContext,
  facts: z.array(fact),
  resumeLinks: z.array(z.string()),
});
export type WriteApplicationPayload = z.infer<typeof writeApplicationPayload>;

export const writeOutreachPayload = z.object({
  companyName: z.string(),
  instructions: z.string().nullable(),
  role: chosenRole.nullable(),
  research,
  person: writerContext,
  facts: z.array(fact),
  contacts: z.array(
    z.object({ id: z.string(), name: z.string(), title: z.string(), why: z.string().nullable(), notes: z.string().nullable(), profile: z.string().nullable() }),
  ),
});
export type WriteOutreachPayload = z.infer<typeof writeOutreachPayload>;

export const fillForm = fillFormPayload.extend({
  person: writerContext,
  facts: z.array(fact),
  research,
  /** Answers to what this form asked on an earlier run. */
  answers: z.array(answeredQuestion).default([]),
});
export type FillFormPayload = z.infer<typeof fillForm>;

/** The whole form again, because the window it was filled in may be gone by the time it is approved. */
export const submitForm = fillForm.extend({ approved: z.array(filledField), agrees: z.array(z.string()) });
export type SubmitFormPayload = z.infer<typeof submitForm>;

const claimed = { id: z.string(), leaseId: z.string() };
export const job = z.discriminatedUnion("type", [
  z.object({ ...claimed, type: z.literal("find_careers"), payload: findCareersPayload }),
  z.object({ ...claimed, type: z.literal("research_company"), payload: researchPayload }),
  z.object({ ...claimed, type: z.literal("write_application"), payload: writeApplicationPayload }),
  z.object({ ...claimed, type: z.literal("write_outreach"), payload: writeOutreachPayload }),
  z.object({ ...claimed, type: z.literal("fill_form"), payload: fillForm }),
  z.object({ ...claimed, type: z.literal("submit_form"), payload: submitForm }),
]);
export type Job = z.infer<typeof job>;
export type JobType = Job["type"];

export const jobSchemas = {
  find_careers: { payload: findCareersPayload, result: findCareersResult },
  research_company: { payload: researchPayload, result: research },
  write_application: { payload: writeApplicationPayload, result: applicationResult },
  write_outreach: { payload: writeOutreachPayload, result: outreachResult },
  fill_form: { payload: fillForm, result: fillFormResult },
  submit_form: { payload: submitForm, result: submitFormResult },
} satisfies Record<JobType, { payload: z.ZodType; result: z.ZodType }>;

/** Forms run beside the research and writing, so approving one never waits for a long research pass. */
export const lanes = {
  claude: ["find_careers", "research_company", "write_application", "write_outreach"],
  forms: ["fill_form", "submit_form"],
} as const satisfies Record<string, readonly JobType[]>;
export type Lane = keyof typeof lanes;

// ---------------------------------------------------------------------------
// Worker API
// ---------------------------------------------------------------------------

export const pairRequest = z.object({
  code: z.string().trim().min(6).max(40),
  name: z.string().trim().min(1).max(60),
});
export const pairResponse = z.object({ token: z.string(), userName: z.string() });

export const claimRequest = z.object({
  protocol: z.number().int(),
  lane: z.enum(["claude", "forms"]).default("claude"),
  /** Whether Claude Code is installed and signed in on this laptop. */
  claude: z.object({ ready: z.boolean(), detail: z.string().max(300) }),
});
export type ClaimRequest = z.infer<typeof claimRequest>;
export const claimResponse = z.object({ job: job.nullable() });

export const questionDraft = z.object({
  prompt: z.string().trim().min(1).max(600),
  options: z.array(z.string().trim().min(1).max(80)).max(6).default([]),
});
export type QuestionDraft = z.infer<typeof questionDraft>;

export const jobReport = z.discriminatedUnion("status", [
  z.object({ status: z.literal("done"), result: z.unknown() }),
  /** Park the job until the person answers. */
  z.object({ status: z.literal("needs_input"), questions: z.array(questionDraft).min(1).max(10) }),
  /** Nothing is wrong with the job; run it later (for example, plan limit reached). */
  z.object({ status: z.literal("deferred"), reason: z.string().max(300), retryInMs: z.number().int().min(1000).max(86_400_000) }),
  z.object({ status: z.literal("failed"), error: z.string().max(1000), retryable: z.boolean() }),
]);
export type JobReport = z.infer<typeof jobReport>;

export const finishRequest = z.object({ leaseId: z.string(), report: jobReport });
export const heartbeatRequest = z.object({
  leaseId: z.string(),
  /** What is happening right now, such as "Reading stripe.com/jobs". */
  activity: z.string().max(200).optional(),
});

/** The person finished a form themselves in the window on their laptop, and the site confirmed it. */
export const submittedRequest = z.object({ targetId: z.uuid(), proof: z.string().max(300) });
