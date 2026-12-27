import { LINKEDIN_NOTE_MAX, X_MAX, type MessageKind } from "@applier/shared";
import { markPerson, removePerson, writeToPerson } from "@/app/actions";
import { MessageDraft } from "@/components/draft";
import { ConfirmSubmit, Submit } from "@/components/form";
import { AddPerson, PersonEmail } from "@/components/people-forms";
import { day, hostOf } from "@/format";
import { acceptedKind, followUpDate, isDue } from "@/next-steps";
import type { ContactWithMessages } from "@/server/services/outreach";
import type { getTarget } from "@/server/services/targets";
import { Out, Part } from "./parts";

type Company = NonNullable<Awaited<ReturnType<typeof getTarget>>>;

export function People({ target: t, contacts, from, isWriting }: { target: Company; contacts: ContactWithMessages[]; from: string; isWriting: boolean }) {
  const due = new Set(t.steps.filter((s) => isDue(s)).map((s) => s.contactId));
  const first = contacts.find((c) => due.has(c.id))?.id;
  return (
    <Part id="people" title="People to write to">
      {contacts.length === 0 && <p className="text-muted">Nobody was found by name. Add someone below and a message gets written for them.</p>}
      {contacts.length > 0 && (
        <ul className="panel divide-rule divide-y">
          {contacts.map((c) => (
            <li key={c.id} id={`person-${c.id}`} className="scroll-mt-4">
              <Person company={t} contact={c} from={from} isWriting={isWriting} open={c.id === first} />
            </li>
          ))}
        </ul>
      )}
      <AddPerson targetId={t.id} />
    </Part>
  );
}

function stage(c: ContactWithMessages) {
  const sent = (kind: MessageKind) => c.messages.find((m) => m.kind === kind)?.sentAt;
  if (c.repliedAt) return "Replied";
  if (sent("email_followup")) return `Followed up ${day(sent("email_followup")!)}`;
  if (c.acceptedAt) return "Connected";
  if (sent("email")) return `Emailed ${day(sent("email")!)}`;
  if (sent("linkedin_note")) return "Invited";
  return c.messages.length ? "Ready to send" : c.wanted ? "" : "Not written yet";
}

const EMAIL_NOTE = {
  published: "Published by them or the company.",
  likely: "Follows how the company writes its addresses. Not confirmed, so it may bounce.",
  typed: "Added by you.",
};

function Person({ company: t, contact: c, from, isWriting, open }: { company: Company; contact: ContactWithMessages; from: string; isWriting: boolean; open: boolean }) {
  const get = (kind: MessageKind) => c.messages.find((m) => m.kind === kind);
  const [email, followUp, note, x] = [get("email"), get("email_followup"), get("linkedin_note"), get("x")];
  const sentAfter = [get("linkedin_applied"), get("linkedin_open")].find((m) => m?.sentAt);
  const afterAccept = sentAfter ?? get(acceptedKind(t.status));
  const isOn = (host: RegExp) => Boolean(c.profileUrl && host.test(hostOf(c.profileUrl)));
  const linkedIn = isOn(/linkedin\.com$/) ? c.profileUrl! : `https://www.linkedin.com/search/results/people/?${new URLSearchParams({ keywords: `${c.name} ${t.companyName}` })}`;
  const linkedInLabel = isOn(/linkedin\.com$/) ? "Copy and open LinkedIn" : "Copy and find them on LinkedIn";
  const card = (m: NonNullable<typeof email>) => ({ id: m.id, subject: m.subject, body: m.body, flags: m.flags, sent: m.sentAt && day(m.sentAt) });

  return (
    <details open={open} className="group">
      <summary className="flex list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="font-semibold">{c.name}</span> <span className="text-muted">{c.title}</span>
        </span>
        <span className="text-muted flex shrink-0 items-center gap-2 text-sm">
          {stage(c)}
          <span aria-hidden className="transition-transform group-open:rotate-90">
            ›
          </span>
        </span>
      </summary>
      <div className="space-y-4 px-4 pb-4">
        {(c.why || c.notes) && <p className="max-w-prose">{c.why ?? c.notes}</p>}
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {c.profileUrl && <Out href={c.profileUrl}>{hostOf(c.profileUrl)}</Out>}
          {c.sourceUrl && <Out href={c.sourceUrl}>Where this comes from</Out>}
        </p>

        {!c.messages.length &&
          (c.wanted && isWriting ? (
            <p className="text-muted text-sm">Their messages are being written.</p>
          ) : (
            <form action={writeToPerson.bind(null, c.id)}>
              <Submit pendingText="Starting">Write to them</Submit>
            </form>
          ))}

        {email && (
          <div>
            <p className="text-sm">
              <span className="font-medium break-all">{c.email ?? "No email address found yet"}</span>
              {c.emailKind && <span className="text-muted"> {EMAIL_NOTE[c.emailKind]}</span>}
            </p>
            <details className="mt-1">
              <summary className="text-muted w-fit text-sm">{c.email ? "Change it" : "Add one"}</summary>
              <PersonEmail contactId={c.id} email={c.email} />
            </details>
          </div>
        )}
        {afterAccept && c.acceptedAt && (
          <MessageDraft
            {...card(afterAccept)}
            title="LinkedIn message, now that you're connected"
            hint={afterAccept.kind === "linkedin_applied" ? "Says that you applied." : "Doesn't say you applied. Mark the company as applied first to get the other version."}
            open={{ kind: "page", url: linkedIn, label: linkedInLabel }}
          />
        )}
        {email && (
          <MessageDraft
            {...card(email)}
            title="Email"
            hint={t.application ? "Download the resume above and attach it in Gmail before you send." : undefined}
            hasSubject
            open={c.email ? { kind: "gmail", to: c.email, from } : undefined}
          />
        )}
        {followUp && email?.sentAt && !c.repliedAt && (
          <MessageDraft
            {...card(followUp)}
            title="Follow-up"
            hint={`For ${day(followUpDate(email.sentAt))}, if they haven't answered. Reply to your own email so it stays in one thread.`}
            open={c.email ? { kind: "page", url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(from)}#search/${encodeURIComponent(`to:${c.email}`)}`, label: "Copy and open the thread" } : undefined}
          />
        )}
        {note && !(c.acceptedAt && !note.sentAt) && <MessageDraft {...card(note)} title="LinkedIn invite note" limit={LINKEDIN_NOTE_MAX} open={{ kind: "page", url: linkedIn, label: linkedInLabel }} />}
        {x && <MessageDraft {...card(x)} title="Message on X" limit={X_MAX} open={isOn(/^(x|twitter)\.com$/) ? { kind: "page", url: c.profileUrl!, label: "Copy and open X" } : undefined} />}

        {c.messages.length > 0 && (
          <div className="border-rule flex flex-wrap gap-2 border-t pt-4">
            <form action={markPerson.bind(null, c.id, "accepted", !c.acceptedAt)}>
              <Submit className="btn-quiet" pendingText="Saving">
                {c.acceptedAt ? "Not connected after all" : "They accepted my invite"}
              </Submit>
            </form>
            <form action={markPerson.bind(null, c.id, "replied", !c.repliedAt)}>
              <Submit className="btn-quiet" pendingText="Saving">
                {c.repliedAt ? "No reply after all" : "They replied"}
              </Submit>
            </form>
            {!c.messages.some((m) => m.sentAt) && (
              <form action={writeToPerson.bind(null, c.id)}>
                <ConfirmSubmit confirm="Replace these drafts" cancel="Keep these">
                  Write again
                </ConfirmSubmit>
              </form>
            )}
            <form action={removePerson.bind(null, c.id)}>
              <ConfirmSubmit confirm={`Remove ${c.name}`}>Remove</ConfirmSubmit>
            </form>
          </div>
        )}
      </div>
    </details>
  );
}
