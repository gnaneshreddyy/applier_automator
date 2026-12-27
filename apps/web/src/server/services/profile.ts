import { levelIds, MAX_ROLES, optionalText, roleIds, webUrl } from "@applier/shared";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { document, profile, savedAnswer } from "../db/schema.ts";

/** Accepts what people paste, with or without https://. */
const optionalUrl = z
  .string()
  .trim()
  .transform((value) => (value && !/^[a-z][a-z0-9+.-]*:/i.test(value) ? `https://${value}` : value))
  .pipe(z.union([z.literal("").transform(() => null), webUrl]));

/** No limit anyone will meet by writing: about 200 pages, past which Claude could no longer read it all at once. */
const MAX_BACKGROUND = 400_000;

export const profileInput = z.object({
  fullName: optionalText(120),
  contactEmail: z.union([z.literal("").transform(() => null), z.email("Enter a valid email address").max(200)]),
  phone: optionalText(40),
  location: optionalText(160),
  linkedinUrl: optionalUrl,
  xUrl: optionalUrl,
  githubUrl: optionalUrl,
  websiteUrl: optionalUrl,
  about: optionalText(MAX_BACKGROUND),
  education: optionalText(MAX_BACKGROUND),
  skills: optionalText(MAX_BACKGROUND),
  roles: z.array(z.enum(roleIds)).max(MAX_ROLES),
  levels: z.array(z.enum(levelIds)).max(levelIds.length),
  targetLocations: optionalText(500),
  workAuthorization: optionalText(500),
  availability: optionalText(500),
  compensation: optionalText(500),
  writingSamples: optionalText(12_000),
});
export type ProfileInput = z.output<typeof profileInput>;
export type ProfileField = keyof ProfileInput;

export async function getProfile(db: Db, userId: string): Promise<Partial<ProfileInput>> {
  const [row] = await db.select().from(profile).where(eq(profile.userId, userId));
  return row ?? {};
}

/** Saves whichever fields are given, so each part of the setup can be saved on its own. */
export async function saveProfile(db: Db, userId: string, changes: Partial<ProfileInput>) {
  await db
    .insert(profile)
    .values({ userId, ...changes })
    .onConflictDoUpdate({ target: profile.userId, set: { ...changes, updatedAt: new Date() } });
}

export async function finishSetup(db: Db, userId: string) {
  const setupDoneAt = new Date();
  await db
    .insert(profile)
    .values({ userId, setupDoneAt })
    .onConflictDoUpdate({ target: profile.userId, set: { setupDoneAt } });
}

export async function isSetupDone(db: Db, userId: string) {
  const [row] = await db.select({ at: profile.setupDoneAt }).from(profile).where(eq(profile.userId, userId));
  return Boolean(row?.at);
}

/** The parts nearly every application form asks for. */
export const essentialFields = {
  fullName: "full name",
  contactEmail: "email",
  phone: "phone",
  location: "location",
  linkedinUrl: "LinkedIn",
  about: "about you",
  education: "education",
  skills: "skills",
  roles: "roles you want",
  workAuthorization: "work authorization",
} satisfies Partial<Record<ProfileField, string>>;

export const isBlank = (value: string | readonly string[] | null | undefined) => !value?.length;

export function missingEssentials(p: Partial<ProfileInput>) {
  return Object.entries(essentialFields)
    .filter(([field]) => isBlank(p[field as ProfileField]))
    .map(([, label]) => label);
}

// --- Saved answers ---------------------------------------------------------

export const savedAnswerInput = z.object({
  question: z.string().trim().min(1, "Write the question").max(500),
  answer: z.string().trim().min(1, "Write the answer").max(4000),
});

export const listSavedAnswers = (db: Db, userId: string) =>
  db.select().from(savedAnswer).where(eq(savedAnswer.userId, userId)).orderBy(asc(savedAnswer.createdAt));

export async function addSavedAnswer(db: Db, userId: string, input: z.output<typeof savedAnswerInput>) {
  await db.insert(savedAnswer).values({ userId, ...input });
}

export async function deleteSavedAnswer(db: Db, userId: string, id: string) {
  await db.delete(savedAnswer).where(and(eq(savedAnswer.id, id), eq(savedAnswer.userId, userId)));
}

// --- Resume ----------------------------------------------------------------

/** Vercel rejects request bodies over 4.5 MB, so this stays under it. */
export const MAX_RESUME_BYTES = 4 * 1024 * 1024;

export function resumeProblem(filename: string, bytes: Uint8Array): string | null {
  if (!bytes.length) return "Choose a PDF file first.";
  if (bytes.length > MAX_RESUME_BYTES) return "That file is over 4 MB. Export a smaller PDF.";
  const isPdf = new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-";
  if (!isPdf || !/\.pdf$/i.test(filename)) return "That file is not a PDF. Export your resume as a PDF.";
  return null;
}

export async function saveResume(db: Db, userId: string, filename: string, bytes: Uint8Array) {
  const values = { filename: filename.slice(-200), size: bytes.length, bytes, createdAt: new Date() };
  await db
    .insert(document)
    .values({ userId, kind: "master_resume", ...values })
    .onConflictDoUpdate({ target: [document.userId, document.kind], set: values });
}

export async function getResumeInfo(db: Db, userId: string) {
  const [row] = await db
    .select({ filename: document.filename, size: document.size, createdAt: document.createdAt })
    .from(document)
    .where(and(eq(document.userId, userId), eq(document.kind, "master_resume")));
  return row ?? null;
}

export async function getResumeFile(db: Db, userId: string) {
  const [row] = await db
    .select()
    .from(document)
    .where(and(eq(document.userId, userId), eq(document.kind, "master_resume")));
  return row ?? null;
}
