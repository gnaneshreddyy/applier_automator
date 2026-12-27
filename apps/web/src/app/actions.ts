"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { webUrl } from "@applier/shared";
import { z } from "zod";
import { profileSections } from "@/profile-sections";
import { getDb } from "@/server/db/client";
import { telegramLink } from "@/server/db/schema";
import { env } from "@/server/env";
import { fillProfileFromResume } from "@/server/resume/fill-profile";
import { editApplication, type ApplicationPart } from "@/server/services/application";
import { createCode } from "@/server/services/codes";
import { approveForm, fillForm } from "@/server/services/forms";
import { addContact, editMessage, markContact, markMessage, newContactInput, removeContact, setContactEmail, writeTo } from "@/server/services/outreach";
import {
  addSavedAnswer,
  deleteSavedAnswer,
  finishSetup,
  getResumeInfo,
  profileInput,
  resumeProblem,
  savedAnswerInput,
  saveProfile,
  saveResume,
  type ProfileField,
} from "@/server/services/profile";
import { answerQuestion } from "@/server/services/questions";
import { createTarget, deleteTarget, manualStatuses, notApplied, rerunTarget, rewriteFor, setTargetStatus } from "@/server/services/targets";
import { removeWorker } from "@/server/services/workers";
import { requireUser } from "@/server/session";
import { telegram } from "@/server/telegram/api";
import { useThisComputer, whoseComputer } from "@/server/this-computer";
import { workerCommand } from "@/server/worker-command";
import { eq } from "drizzle-orm";

/** Actions can be called with anything, not only what the page sends, so each one checks who and what. */
const id = z.uuid();

export interface FormState {
  message?: string;
  errors?: Record<string, string>;
  ok?: boolean;
  /** Changes on every result, so a form can tell two identical ones apart. */
  at?: number;
}

const refreshAll = () => revalidatePath("/", "layout");

export async function addCompany(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const text = `${form.get("company") ?? ""}\n${form.get("notes") ?? ""}`;
  const added = String(form.get("company") ?? "").trim() ? await createTarget(await getDb(), user.id, text, "web") : null;
  if (!added) return { errors: { company: "Type a company name." }, at: Date.now() };
  if (!added.isNew) redirect(`/companies/${added.target.id}`);
  refreshAll();
  return { ok: true, message: `Added ${added.target.companyName}.`, at: Date.now() };
}

export async function rerunCompany(targetId: string, from: "lookup" | "research") {
  const user = await requireUser();
  await rerunTarget(await getDb(), user.id, id.parse(targetId), z.enum(["lookup", "research"]).parse(from));
  refreshAll();
}

export async function markCompany(targetId: string, form: FormData) {
  const user = await requireUser();
  const status = z.enum(manualStatuses).parse(form.get("status"));
  await setTargetStatus(await getDb(), user.id, id.parse(targetId), status);
  refreshAll();
}

export async function rewriteCompany(targetId: string, form: FormData) {
  const user = await requireUser();
  const role = form.get("role");
  await rewriteFor(await getDb(), user.id, id.parse(targetId), typeof role === "string" ? role : null);
  refreshAll();
}

export async function fillCompanyForm(targetId: string, trustedHost: string | null) {
  const user = await requireUser();
  await fillForm(await getDb(), user.id, id.parse(targetId), z.string().max(200).nullable().parse(trustedHost));
  refreshAll();
}

export async function approveCompanyForm(targetId: string, key: string) {
  const user = await requireUser();
  await approveForm(await getDb(), user.id, id.parse(targetId), z.string().max(40).parse(key));
  refreshAll();
}

export async function undoApplied(targetId: string) {
  const user = await requireUser();
  await notApplied(await getDb(), user.id, id.parse(targetId));
  refreshAll();
}

const applicationPart = z.discriminatedUnion("part", [
  z.object({ part: z.literal("cover") }),
  z.object({ part: z.literal("answer"), index: z.int().min(0) }),
  z.object({ part: z.literal("bullet"), section: z.int().min(0), entry: z.int().min(0), bullet: z.int().min(0) }),
]);
const TOO_LONG = "Too long to save, or empty.";

export async function saveApplicationText(targetId: string, part: ApplicationPart, text: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const value = z.string().trim().min(1).max(4000).safeParse(text);
  if (!value.success) return { error: TOO_LONG };
  const saved = await editApplication(await getDb(), user.id, id.parse(targetId), applicationPart.parse(part), value.data);
  if (!saved) return { error: TOO_LONG };
  refreshAll();
  return {};
}

export async function saveMessage(messageId: string, changes: { subject: string | null; body: string }): Promise<{ error?: string }> {
  const user = await requireUser();
  const value = z.object({ subject: z.string().trim().max(150).nullable(), body: z.string().trim().min(1).max(4000) }).safeParse(changes);
  if (!value.success) return { error: TOO_LONG };
  await editMessage(await getDb(), user.id, id.parse(messageId), value.data);
  refreshAll();
  return {};
}

export async function markMessageSent(messageId: string, sent: boolean) {
  const user = await requireUser();
  await markMessage(await getDb(), user.id, id.parse(messageId), sent === true);
  refreshAll();
}

export async function markPerson(contactId: string, what: "accepted" | "replied", happened: boolean) {
  const user = await requireUser();
  await markContact(await getDb(), user.id, id.parse(contactId), z.enum(["accepted", "replied"]).parse(what), happened === true);
  refreshAll();
}

export async function addPerson(targetId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const text = (name: string) => String(form.get(name) ?? "");
  const parsed = newContactInput.safeParse({ name: text("name"), title: text("title"), profileUrl: text("profileUrl"), notes: text("notes") });
  if (!parsed.success) return { errors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])), at: Date.now() };
  const link = parsed.data.profileUrl;
  const url = link ? webUrl.safeParse(/^https?:\/\//i.test(link) ? link : `https://${link}`) : null;
  if (url && !url.success) return { errors: { profileUrl: "That doesn't look like a web address." }, at: Date.now() };
  await addContact(await getDb(), user.id, id.parse(targetId), { ...parsed.data, profileUrl: url?.data ?? null });
  refreshAll();
  return { ok: true, at: Date.now() };
}

export async function savePersonEmail(contactId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const value = String(form.get("email") ?? "").trim();
  if (value && !z.email().safeParse(value).success) return { errors: { email: "That doesn't look like an email address." }, at: Date.now() };
  await setContactEmail(await getDb(), user.id, id.parse(contactId), value || null);
  refreshAll();
  return { ok: true, at: Date.now() };
}

export async function writeToPerson(contactId: string) {
  const user = await requireUser();
  await writeTo(await getDb(), user.id, id.parse(contactId));
  refreshAll();
}

export async function removePerson(contactId: string) {
  const user = await requireUser();
  await removeContact(await getDb(), user.id, id.parse(contactId));
  refreshAll();
}

export async function removeCompany(targetId: string) {
  const user = await requireUser();
  await deleteTarget(await getDb(), user.id, id.parse(targetId));
  refreshAll();
  redirect("/");
}

export async function submitAnswer(questionId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const answer = String(form.get("option") ?? form.get("answer") ?? "").trim();
  if (!answer) return { errors: { answer: "Write an answer first." }, at: Date.now() };
  await answerQuestion(await getDb(), user.id, id.parse(questionId), answer);
  // Already answered from Telegram is fine too: the refresh shows it gone.
  refreshAll();
  return { ok: true, at: Date.now() };
}

export async function saveSection(sectionId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const section = profileSections.find((s) => s.id === sectionId);
  if (!section) return { message: "That part of the form no longer exists. Reload the page." };

  const names = section.fields.map((field) => field.name);
  const shape = Object.fromEntries(names.map((name) => [name, profileInput.shape[name]])) as Pick<
    typeof profileInput.shape,
    ProfileField
  >;
  const values = Object.fromEntries(
    section.fields.map(({ name, type }) => [name, type === "choice" ? form.getAll(name) : String(form.get(name) ?? "")]),
  );
  const parsed = z.object(shape).safeParse(values);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= friendly(String(issue.path[0]), issue);
    return { errors, message: "Some answers need another look.", at: Date.now() };
  }
  await saveProfile(await getDb(), user.id, parsed.data);
  refreshAll();
  return { ok: true, message: "Saved", at: Date.now() };
}

export interface ResumeState extends FormState {
  /** False when there was no text in the file to read. */
  readable?: boolean;
  filled?: ProfileField[];
}

/** Takes a new resume, or the one already saved, and fills in the profile from it. */
export async function readResume(_: ResumeState, form: FormData): Promise<ResumeState> {
  const user = await requireUser();
  const db = await getDb();
  const at = Date.now();

  const file = form.get("resume");
  if (file instanceof File && file.size > 0) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const problem = resumeProblem(file.name, bytes);
    if (problem) return { errors: { resume: problem }, at };
    await saveResume(db, user.id, file.name, bytes);
  } else if (!(await getResumeInfo(db, user.id))) {
    return { errors: { resume: "Choose a PDF file first." }, at };
  }

  const { readable, filled } = await fillProfileFromResume(db, user.id, { replace: form.get("replace") === "yes" });
  refreshAll();
  const message = !readable
    ? "Your resume is saved, but there's no text in it to read. It may be a scan or a picture. Export it from the program you wrote it in, or type your answers."
    : !filled.length
      ? "Nothing to fill in. Your answers are already there."
      : undefined;
  return { ok: true, readable, filled, message, at };
}

function friendly(field: string, issue: z.core.$ZodIssue) {
  if (field.endsWith("Url")) return "That doesn't look like a web address.";
  if (field === "contactEmail") return "That doesn't look like an email address.";
  if (issue.code === "too_big" && issue.origin === "array") return `Pick up to ${issue.maximum}.`;
  if (issue.code === "too_big") return `Too long. Keep it under ${issue.maximum} characters.`;
  return "This can't be saved as written.";
}

export async function completeSetup() {
  const user = await requireUser();
  const db = await getDb();
  await finishSetup(db, user.id);
  // On their own computer there is nothing to decide, so it starts working right away.
  if ((await whoseComputer(db, user.id)) === "unused") await useThisComputer(db, user.id);
  refreshAll();
  redirect("/");
}

export async function saveAnswer(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = savedAnswerInput.safeParse({ question: form.get("question"), answer: form.get("answer") });
  if (!parsed.success) {
    return {
      errors: Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message])),
      at: Date.now(),
    };
  }
  await addSavedAnswer(await getDb(), user.id, parsed.data);
  refreshAll();
  return { ok: true, at: Date.now() };
}

export async function removeAnswer(answerId: string) {
  const user = await requireUser();
  await deleteSavedAnswer(await getDb(), user.id, id.parse(answerId));
  refreshAll();
}

export async function connectTelegram() {
  const user = await requireUser();
  const tg = telegram();
  if (!tg) return;
  const [username, code] = await Promise.all([tg.username(), createCode(await getDb(), user.id, "link_telegram")]);
  redirect(`https://t.me/${username}?start=${code}`);
}

export async function disconnectTelegram() {
  const user = await requireUser();
  await (await getDb()).delete(telegramLink).where(eq(telegramLink.userId, user.id));
  refreshAll();
}

export interface CodeState {
  value?: string;
}

export async function connectThisComputer() {
  const user = await requireUser();
  await useThisComputer(await getDb(), user.id);
  refreshAll();
}

export async function newLaptopCommand(): Promise<CodeState> {
  const user = await requireUser();
  const code = await createCode(await getDb(), user.id, "pair_worker");
  return { value: workerCommand(`connect ${env().APP_URL} ${code}`) };
}

export async function newInviteLink(): Promise<CodeState> {
  const user = await requireUser();
  const code = await createCode(await getDb(), user.id, "invite");
  return { value: `${env().APP_URL}/join?code=${code}` };
}

export async function forgetLaptop(workerId: string) {
  const user = await requireUser();
  await removeWorker(await getDb(), user.id, id.parse(workerId));
  refreshAll();
}
