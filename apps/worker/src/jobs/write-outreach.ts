import { draftedMessage, type DraftedMessage, type JobReport, type MessageKind, type WriteOutreachPayload } from "@applier/shared";
import { z } from "zod";
import type { Claude } from "../claude.ts";
import { everythingAbout, polish, VOICE, type Piece } from "./polish.ts";
import type { RunOptions } from "./run-options.ts";
import { voiceOf } from "./write-application.ts";

const INSTRUCTIONS = `
You are drafting messages from a job seeker to people at one company. Each is read and sent by the person
themselves, one at a time. A reply from one of these people is worth more than the application, so each message has
to be one that only this person could have written, to only this reader.

The input is JSON: the company, "role" (null when nothing fitting is open), "research", "person", "facts" (what is
true about them) and "contacts". For every contact, return one item with the same "contactId":

- emailSubject: up to 8 words, specific, in lower-key wording a person would type. Never "Application for".
- email: 60 to 120 words. First, one concrete thing about this reader's own work or their team's, from the research
  or the contact's "why" and "notes", and what the person made of it. Then the one thing the person has built that
  bears most on it, with its result. Then a single small ask that is easy to answer: whether they are the right
  person, whether they would refer them, or a question about the work. Say they are applying for the role, or, when
  "role" is null, that they are looking for an internship or the level they want. Say their resume is attached.
  End with their name, and one link if it helps.
- followUp: 25 to 55 words, sent two working days later in the same thread. Add one new useful thing. No guilt, no
  "just checking in", no "bumping this".
- linkedinNote: under 190 characters including spaces. Why this reader, in one or two sentences. No ask for a job.
- linkedinApplied: 40 to 80 words, sent once they accept, for when the person HAS applied. Thanks them briefly, says
  they applied for the role, gives the one relevant thing they have done or truly share, and asks if they would
  refer them.
- linkedinOpen: the same moment, for when they have NOT applied. Starts from what the two have in common (similar
  work, the same college), mentions the opening, and asks if there is a way they could refer them.
- x: under 260 characters, only for a founder or someone whose "profile" is on X. Otherwise null.

Rules:
- No two contacts get the same opening, example or ask. People at one company compare notes.
- Never claim the two have met, used the same thing or studied together unless the input says so.
- If you know nothing specific about a contact, be brief and honest about why you picked them.

${VOICE}
`.trim();

const answer = z.object({
  messages: z.array(
    z.object({
      contactId: z.string(),
      emailSubject: z.string(),
      email: z.string(),
      followUp: z.string(),
      linkedinNote: z.string(),
      linkedinApplied: z.string(),
      linkedinOpen: z.string(),
      x: z.string().nullable(),
    }),
  ),
});

const FIELDS: [MessageKind, "email" | "followUp" | "linkedinNote" | "linkedinApplied" | "linkedinOpen" | "x"][] = [
  ["email", "email"],
  ["email_followup", "followUp"],
  ["linkedin_note", "linkedinNote"],
  ["linkedin_applied", "linkedinApplied"],
  ["linkedin_open", "linkedinOpen"],
  ["x", "x"],
];

export async function writeOutreach(claude: Claude, payload: WriteOutreachPayload, options: RunOptions): Promise<JobReport> {
  const { person, facts, contacts, research, role } = payload;
  options.onActivity(`Writing to ${contacts.map((c) => c.name).join(", ")}`.slice(0, 200));
  const { messages } = await claude.ask({ instructions: INSTRUCTIONS, input: payload, schema: answer, timeoutMs: 20 * 60_000, ...options });

  const known = new Set(contacts.map((c) => c.id));
  const drafts = messages.filter((m) => known.has(m.contactId));
  if (!drafts.length) return { status: "failed", error: "No messages came back", retryable: true };

  const pieces: (Piece & { contactId: string; kind: MessageKind; subject: string | null })[] = drafts.flatMap((m) =>
    FIELDS.flatMap(([kind, field]) => {
      const text = m[field]?.trim();
      return text ? [{ id: `${m.contactId}/${kind}`, contactId: m.contactId, kind, text, subject: kind === "email" ? m.emailSubject : null }] : [];
    }),
  );
  const background = [research, role, contacts, payload.companyName].map((part) => JSON.stringify(part)).join("\n");
  const polished = await polish(claude, pieces.map(({ id, kind, text }) => ({ id, kind, text })), { person: everythingAbout(person, facts), background }, voiceOf(person), options);

  const result = pieces.flatMap((p): DraftedMessage[] => {
    const parsed = draftedMessage.safeParse({
      contactId: p.contactId,
      kind: p.kind,
      subject: p.subject?.slice(0, 150),
      body: polished.textOf(p.id).slice(0, 4000),
      flags: polished.problemsOf(p.id).map((problem) => `This ${problem}.`.slice(0, 400)),
    });
    return parsed.success ? [parsed.data] : [];
  });
  return { status: "done", result: { messages: result } };
}
