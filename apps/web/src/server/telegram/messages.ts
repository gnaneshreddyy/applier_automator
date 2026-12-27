import type { MessageKind, Research } from "@applier/shared";
import { acceptedKind } from "../../next-steps.ts";
import type { ContactWithMessages, Message } from "../services/outreach.ts";
import type { FleetSummary } from "./notify.ts";
import type { Question } from "../services/jobs.ts";
import type { Target } from "../services/targets.ts";
import { reviewKey } from "../../review-key.ts";
import { statusLabel } from "../../status.ts";
import { env } from "../env.ts";
import { escapeHtml, type Button, type OutgoingMessage } from "./api.ts";

export const targetName = (t: Pick<Target, "companyName" | "roleHint">) =>
  `<b>${escapeHtml(t.companyName)}</b>${t.roleHint ? ` (${escapeHtml(t.roleHint)})` : ""}`;

/** Telegram refuses buttons that link to localhost, so in development the link is left out. */
function openInApp(targetId: string): Button[] {
  const base = env().APP_URL;
  return base.startsWith("https://") ? [{ text: "Open in Applier", url: `${base}/companies/${targetId}` }] : [];
}

export function targetMessage(t: Target): OutgoingMessage {
  const summary = t.summary ? `\n\n${escapeHtml(t.summary)}` : "";
  const careers: Button[] = t.careersUrl ? [{ text: "Careers page", url: t.careersUrl }] : [];
  switch (t.status) {
    case "ready":
      return {
        html: `${targetName(t)}: ${t.application ? "your resume and messages are ready" : "research is done"}.${t.research ? researchDigest(t) : summary}`,
        buttons: rows(
          t.role ? [{ text: "Open the job", url: t.role.url }] : careers,
          [
            ...(t.research?.people.length ? [{ text: "Send me the messages", callback_data: `drafts:${t.id}` }] : []),
            ...(t.role ? [{ text: "I applied", callback_data: `applied:${t.id}` }] : []),
          ],
          openInApp(t.id),
        ),
      };
    case "no_openings":
      return {
        html: `${targetName(t)}: nothing is open right now.${summary}\n\nI can still research them, in case you want to write to someone there.`,
        buttons: rows([{ text: "Research anyway", callback_data: `research:${t.id}` }], careers, openInApp(t.id)),
      };
    case "not_found":
      return {
        html: `${targetName(t)}: I couldn't find a careers page.${summary}\n\nIf the name is common, send it again with the website.`,
        buttons: rows(openInApp(t.id)),
      };
    case "failed":
      return {
        html: `${targetName(t)}: I had to stop.${summary}`,
        buttons: rows([{ text: "Try again", callback_data: `retry:${t.id}` }], openInApp(t.id)),
      };
    default:
      return { html: `${targetName(t)}: ${statusLabel[t.status].toLowerCase()}.`, buttons: rows(openInApp(t.id)) };
  }
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Everything about to be sent, so that approving from a phone is a real decision. */
export function formMessage(t: Target): OutgoingMessage | null {
  const { form } = t;
  const again: Button = { text: "Fill it in again", callback_data: `fill:${t.id}` };
  switch (form?.state) {
    case "submitted":
      return { html: `Applied to ${targetName(t)}.\n\nTheir site said: <i>${escapeHtml(form.proof)}</i>`, buttons: rows(openInApp(t.id)) };
    case "unconfirmed":
      return { html: `${targetName(t)}: it may have gone through.\n\n${escapeHtml(form.note)}`, buttons: rows([{ text: "It went through", callback_data: `applied:${t.id}` }], openInApp(t.id)) };
    case "stopped":
      return { html: `${targetName(t)}: the form isn't filled in. ${escapeHtml(form.reason)}.`, buttons: rows([form.unknownHost ? { text: "Open the job", url: t.role!.url } : again], openInApp(t.id)) };
    case "review": {
      const { review, note } = form;
      const why = note ? `\n${escapeHtml(note)}.` : "";
      if (review.todo.length) {
        const steps = review.todo.map((step, index) => `\n${index + 1}. ${escapeHtml(step)}`).join("");
        return { html: `${targetName(t)}: the form is filled in and needs you to finish it, in the browser window on your laptop.${why}\n${steps}\n\nI'll tell you when it goes through.`, buttons: rows([again], openInApp(t.id)) };
      }
      const fields = review.fields.map((f) => `\n<b>${escapeHtml(clip(f.label, 90))}</b>: ${escapeHtml(clip(f.value.replaceAll(" | ", ", "), 160))}`);
      let shown = "";
      for (const line of fields) if (shown.length + line.length < 2600) shown += line;
      const more = fields.length > shown.split("\n").length - 1 ? "\n\nThere is more on the website." : "";
      const agrees = review.agrees.length ? `\n\nSending it also agrees to:${review.agrees.slice(0, 4).map((a) => `\n• ${escapeHtml(clip(a, 220))}`).join("")}${review.agrees.length > 4 ? `\n• and ${review.agrees.length - 4} more, on the website` : ""}` : "";
      return { html: `${targetName(t)}: ready to send. Nothing has been sent yet.${why}\n${shown}${more}${agrees}`, buttons: rows([{ text: "Approve and send", callback_data: `send:${t.id}:${reviewKey(review)}` }], [again], openInApp(t.id)) };
    }
    default:
      return null;
  }
}

/** Enough to decide on from a phone; the website has the rest. */
function researchDigest({ role, research, application }: Target) {
  const { people } = research as Research;
  const best = role
    ? `\n\nBest match: <a href="${escapeHtml(role.url)}">${escapeHtml(role.title)}</a> (${role.fit} fit)\n${escapeHtml(role.why)}`
    : "\n\nNo open role matches what you're looking for.";
  const names = people.slice(0, 3).map((p) => `\n• ${escapeHtml(p.name)}, ${escapeHtml(p.title)}`);
  const open = application?.answers.filter((a) => a.onForm && !a.answer).length ?? 0;
  const todo = open ? `\n\nThe form asks ${open} thing${open === 1 ? "" : "s"} only you can answer. They're on the website.` : "";
  return best + todo + (names.length ? `\n\nPeople worth reaching:${names.join("")}` : "");
}

const KIND: Record<MessageKind, string> = {
  email: "Email",
  email_followup: "Follow-up email",
  linkedin_note: "LinkedIn invite note",
  linkedin_applied: "LinkedIn message",
  linkedin_open: "LinkedIn message",
  x: "Message on X",
};

/** One message per bubble, in a block that copies with a tap. */
function draftMessage(c: ContactWithMessages, m: Message): OutgoingMessage {
  const to = m.kind.startsWith("email") && c.email ? `\n<code>${escapeHtml(c.email)}</code>${c.emailKind === "likely" ? " (not confirmed)" : ""}` : "";
  const subject = m.subject ? `\n<code>${escapeHtml(m.subject)}</code>` : "";
  return {
    html: `<b>${escapeHtml(c.name)}</b>, ${escapeHtml(c.title)}\n${KIND[m.kind]}${to}${subject}\n\n<pre>${escapeHtml(m.body)}</pre>`,
    buttons: rows(
      c.profileUrl && !m.kind.startsWith("email") ? [{ text: "Open their profile", url: c.profileUrl }] : [],
      [{ text: "I sent this", callback_data: `sent:${m.id}` }],
      m.kind === "linkedin_note" ? [{ text: "They accepted", callback_data: `accepted:${c.id}` }] : [],
    ),
  };
}

/** What could be sent to one person right now. Later messages wait for their moment. */
export function draftsFor(t: Pick<Target, "status">, c: ContactWithMessages, isFollowUpDue = false): OutgoingMessage[] {
  if (c.repliedAt) return [];
  const get = (kind: MessageKind) => c.messages.find((m) => m.kind === kind && !m.sentAt);
  const isMessaged = c.messages.some((m) => m.kind.match(/^linkedin_(applied|open)$/) && m.sentAt);
  const now = c.acceptedAt ? [isMessaged ? undefined : get(acceptedKind(t.status)), get("email")] : [get("email"), get("linkedin_note")];
  if (isFollowUpDue) now.unshift(get("email_followup"));
  return now.filter((m) => m !== undefined).map((m) => draftMessage(c, m));
}

export function questionMessage(t: Pick<Target, "companyName" | "roleHint">, q: Question): OutgoingMessage {
  const how = q.options.length ? "Tap an answer, or reply to this message with your own." : "Reply to this message with your answer.";
  return {
    html: `${targetName(t)}\n${escapeHtml(q.prompt)}\n\n<i>${how}</i>`,
    buttons: q.options.map((option, index) => [{ text: option, callback_data: `answer:${q.id}:${index}` }]),
  };
}

export const answeredMessage = (q: Question, answer: string) =>
  `${escapeHtml(q.prompt)}\n\n<b>${escapeHtml(answer)}</b>`;

export function addedMessage(t: Target, isNew: boolean, fleet: FleetSummary): OutgoingMessage {
  if (!isNew) {
    return {
      html: `${targetName(t)} is already on your list: ${statusLabel[t.status].toLowerCase()}.`,
      buttons: rows(openInApp(t.id)),
    };
  }
  const next = {
    online: "Looking now.",
    claude_not_ready: "Your laptop is on, but Claude Code isn't signed in there. Run <code>claude</code> on it to fix that.",
    offline: "The worker on your laptop isn't running, so I'll start when it is.",
    none: "The worker on your laptop isn't set up yet. Start it from Settings on the website, and I'll begin.",
  }[fleet];
  return { html: `Added ${targetName(t)}. ${next}` };
}

export const HELP = [
  "Send me a company name. I'll research it, write your resume and answers for the best role, and draft messages to people there.",
  "",
  "<code>Stripe</code>",
  "<code>Stripe - backend intern</code>",
  "",
  "Put anything else I should know on the next line.",
  "",
  "/status shows your companies",
  "/questions shows anything waiting on you",
  "/disconnect unlinks this chat",
].join("\n");

const rows = (...candidates: Button[][]) => candidates.filter((row) => row.length > 0);
