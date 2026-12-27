import type { FormState, MessageKind } from "@applier/shared";
import type { TargetStatus } from "./server/db/schema.ts";

/** Follow up two working days later, so nothing lands on a weekend. */
const FOLLOW_UP_DAYS = 2;

interface StepTarget {
  status: TargetStatus;
  role: { title: string } | null;
  form?: FormState | null;
  /** The form is being filled in or sent right now. */
  isApplying?: boolean;
}
interface StepContact {
  id: string;
  name: string;
  email: string | null;
  acceptedAt: Date | null;
  repliedAt: Date | null;
  messages: { id: string; kind: MessageKind; sentAt: Date | null }[];
}
export interface Step {
  text: string;
  /** In the future when it is waiting for its day. */
  due: Date | null;
  contactId?: string;
}

export function followUpDate(sent: Date) {
  const due = new Date(sent);
  for (let left = FOLLOW_UP_DAYS; left > 0; ) {
    due.setDate(due.getDate() + 1);
    if (due.getDay() % 6 !== 0) left--;
  }
  due.setHours(9, 0, 0, 0);
  return due;
}

/** The message that suits where things stand: someone who accepts hears about the application only if there is one. */
export const acceptedKind = (status: TargetStatus): MessageKind => (status === "ready" || status === "no_openings" ? "linkedin_open" : "linkedin_applied");

function applyStep(title: string, form: FormState | null) {
  if (form?.state === "asking") return "Answer what their form asks";
  if (form?.state === "review") return form.review.todo.length ? `Finish the form for ${title} on your laptop` : `Check and approve your application for ${title}`;
  if (form?.state === "unconfirmed") return "Check whether your application went through";
  return `Apply for ${title}`;
}

/** Everything the person could do for one company, most useful first. Later steps come after what is due now. */
export function nextSteps(t: StepTarget, contacts: StepContact[], now = new Date()): Step[] {
  if (!["ready", "applied"].includes(t.status)) return [];
  const steps: (Step & { rank: number })[] = [];
  if (t.status === "ready" && t.role && !t.isApplying) steps.push({ text: applyStep(t.role.title, t.form ?? null), due: null, rank: t.form ? -1 : 1 });
  for (const c of contacts) {
    if (c.repliedAt) continue;
    const add = (rank: number, text: string, due: Date | null = null) => steps.push({ text, due, contactId: c.id, rank });
    const get = (kind: MessageKind) => c.messages.find((m) => m.kind === kind);
    const [email, followUp, note, afterAccept] = [get("email"), get("email_followup"), get("linkedin_note"), get(acceptedKind(t.status))];
    const isMessaged = Boolean(get("linkedin_applied")?.sentAt || get("linkedin_open")?.sentAt);

    if (c.acceptedAt && afterAccept && !isMessaged) add(0, `Message ${c.name}, who accepted your invite`);
    if (email && !email.sentAt && c.email) add(2, `Email ${c.name}`);
    if (email?.sentAt && followUp && !followUp.sentAt) add(1.5, `Follow up with ${c.name}`, followUpDate(email.sentAt));
    if (note && !note.sentAt && !c.acceptedAt) add(3, `Connect with ${c.name} on LinkedIn`);
  }
  const isLater = (s: Step) => Boolean(s.due && s.due > now);
  return steps
    .sort((a, b) => Number(isLater(a)) - Number(isLater(b)) || a.rank - b.rank || Number(a.due) - Number(b.due))
    .map(({ rank: _, ...step }) => step);
}

export const isDue = (step: Step, now = new Date()) => !step.due || step.due <= now;
