import { likelyEmail, type DraftedMessage, type MessageKind, type Research } from "@applier/shared";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { contact, message, target } from "../db/schema.ts";
import { addEvent, enqueue, type Target } from "./targets.ts";

export type Contact = typeof contact.$inferSelect;
export type Message = typeof message.$inferSelect;
export type ContactWithMessages = Contact & { messages: Message[] };

/** Written for right away. The rest wait until asked for, since each one uses some of the Claude plan. */
const WRITE_FIRST = 5;

const nameKey = (name: string) => name.toLowerCase().replace(/[^\p{L}]+/gu, "");
const plainEmail = z.email().max(200);

/** Brings the list in line with new research. People already written to, or added by hand, are left alone. */
export async function syncContacts(db: Db, t: Pick<Target, "id" | "userId">, { people, emailFormat }: Research) {
  const existing = await db.select().from(contact).where(eq(contact.targetId, t.id));
  const byName = new Map(existing.map((c) => [nameKey(c.name), c]));
  const seen = new Set<string>();
  for (const [position, person] of people.entries()) {
    const key = nameKey(person.name);
    if (seen.has(key)) continue;
    seen.add(key);
    const published = plainEmail.safeParse(person.email).data ?? null;
    const likely = !published && emailFormat ? likelyEmail(person.name, emailFormat.pattern, emailFormat.domain) : null;
    const known = byName.get(key);
    const details = {
      title: person.title,
      why: person.why,
      profileUrl: person.profile ?? known?.profileUrl ?? null,
      sourceUrl: person.source,
      position,
      ...(known?.emailKind !== "typed" && { email: published ?? likely, emailKind: published ? ("published" as const) : likely ? ("likely" as const) : null }),
    };
    if (known) await db.update(contact).set(details).where(eq(contact.id, known.id));
    else await db.insert(contact).values({ userId: t.userId, targetId: t.id, name: person.name, origin: "research", wanted: position < WRITE_FIRST, ...details });
  }
  // Someone a new pass no longer finds is dropped, unless there is already some history with them.
  const contacted = db.select({ id: message.contactId }).from(message).where(isNotNull(message.sentAt));
  const gone = existing.filter((c) => c.origin === "research" && !seen.has(nameKey(c.name))).map((c) => c.id);
  if (gone.length) await db.delete(contact).where(and(inArray(contact.id, gone), notInArray(contact.id, contacted)));
}

/** People still waiting for something to be written, most useful first. */
export function unwritten(db: Db, targetId: string) {
  const written = db.select({ id: message.contactId }).from(message);
  return db
    .select()
    .from(contact)
    .where(and(eq(contact.targetId, targetId), eq(contact.wanted, true), notInArray(contact.id, written)))
    .orderBy(asc(contact.origin), asc(contact.position))
    .limit(WRITE_FIRST);
}

export async function saveDrafts(db: Db, t: Pick<Target, "id" | "userId">, drafts: DraftedMessage[]) {
  const own = new Set((await db.select({ id: contact.id }).from(contact).where(eq(contact.targetId, t.id))).map((c) => c.id));
  const values = drafts.filter((d) => own.has(d.contactId)).map((d) => ({ ...d, userId: t.userId }));
  if (values.length) await db.insert(message).values(values).onConflictDoNothing();
}

/** People who were asked for and came back without a message are not asked for again until the person says so. */
export async function giveUpOn(db: Db, contactIds: string[]) {
  if (!contactIds.length) return;
  const written = db.select({ id: message.contactId }).from(message);
  await db.update(contact).set({ wanted: false }).where(and(inArray(contact.id, contactIds), notInArray(contact.id, written)));
}

/** Clears drafts so they get written again, for example for another role. Anything sent stays as it was sent. */
export async function dropUnsent(db: Db, targetId: string) {
  const ids = db.select({ id: contact.id }).from(contact).where(eq(contact.targetId, targetId));
  const contacted = db.select({ id: message.contactId }).from(message).where(isNotNull(message.sentAt));
  await db.delete(message).where(and(inArray(message.contactId, ids), notInArray(message.contactId, contacted)));
}

export async function listContacts(db: Db, userId: string, targetId?: string): Promise<ContactWithMessages[]> {
  const mine = and(eq(contact.userId, userId), targetId ? eq(contact.targetId, targetId) : undefined);
  const contacts = await db.select().from(contact).where(mine).orderBy(desc(contact.wanted), asc(contact.position), asc(contact.createdAt));
  if (!contacts.length) return [];
  const messages = await db.select().from(message).where(inArray(message.contactId, contacts.map((c) => c.id)));
  return contacts.map((c) => ({ ...c, messages: messages.filter((m) => m.contactId === c.id) }));
}

/** The last few drafts they rewrote and sent, as examples of their own voice. */
export async function ownEdits(db: Db, userId: string) {
  const rows = await db
    .select({ body: message.body })
    .from(message)
    .where(and(eq(message.userId, userId), eq(message.edited, true), isNotNull(message.sentAt)))
    .orderBy(desc(message.sentAt))
    .limit(5);
  return rows.map((row) => row.body);
}

// --- What the person does --------------------------------------------------

export const newContactInput = z.object({
  name: z.string().trim().min(2, "Write their name").max(120),
  title: z.string().trim().max(200),
  profileUrl: z.string().trim().max(500),
  notes: z.string().trim().max(4000),
});

export async function addContact(db: Db, userId: string, targetId: string, input: Omit<z.output<typeof newContactInput>, "profileUrl"> & { profileUrl: string | null }) {
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(target).where(and(eq(target.id, targetId), eq(target.userId, userId)));
    if (!t) return null;
    const format = t.research?.emailFormat;
    const email = format ? likelyEmail(input.name, format.pattern, format.domain) : null;
    const [added] = await tx
      .insert(contact)
      .values({ ...input, userId, targetId, origin: "added", wanted: true, position: sql`(select coalesce(max(position) + 1, 0) from contact where target_id = ${targetId})`, email, emailKind: email ? "likely" : null, notes: input.notes || null })
      .returning();
    // Before the research is in there is nothing to write from. They are picked up when it is.
    if (t.research) await enqueue(tx, t, "write_outreach");
    await addEvent(tx, targetId, `You added ${input.name}`);
    return added!;
  });
}

const ownContact = (userId: string, id: string) => and(eq(contact.id, id), eq(contact.userId, userId));

export async function writeTo(db: Db, userId: string, contactId: string) {
  await db.transaction(async (tx) => {
    const [found] = await tx.update(contact).set({ wanted: true }).where(ownContact(userId, contactId)).returning();
    if (!found) return;
    await tx.delete(message).where(and(eq(message.contactId, contactId), isNull(message.sentAt)));
    const [left] = await tx.select({ id: message.id }).from(message).where(eq(message.contactId, contactId)).limit(1);
    const [t] = await tx.select().from(target).where(eq(target.id, found.targetId));
    if (!left && t?.research) await enqueue(tx, t, "write_outreach");
  });
}

export const removeContact = (db: Db, userId: string, contactId: string) => db.delete(contact).where(ownContact(userId, contactId));

export async function setContactEmail(db: Db, userId: string, contactId: string, email: string | null) {
  await db.update(contact).set({ email, emailKind: email ? "typed" : null }).where(ownContact(userId, contactId));
}

export async function markContact(db: Db, userId: string, contactId: string, what: "accepted" | "replied", happened: boolean) {
  const when = happened ? new Date() : null;
  const [updated] = await db
    .update(contact)
    .set(what === "accepted" ? { acceptedAt: when } : { repliedAt: when })
    .where(ownContact(userId, contactId))
    .returning();
  if (updated && happened) await addEvent(db, updated.targetId, what === "accepted" ? `${updated.name} accepted your invite` : `${updated.name} replied`);
  return updated ?? null;
}

const ownMessage = (userId: string, id: string) => and(eq(message.id, id), eq(message.userId, userId));

export async function editMessage(db: Db, userId: string, messageId: string, changes: { subject: string | null; body: string }) {
  await db
    .update(message)
    .set({ ...changes, flags: [], edited: true })
    .where(and(ownMessage(userId, messageId), isNull(message.sentAt), ne(message.body, changes.body)));
  await db.update(message).set({ subject: changes.subject }).where(and(ownMessage(userId, messageId), isNull(message.sentAt)));
}

const SENT: Record<MessageKind, (name: string) => string> = {
  email: (name) => `You emailed ${name}`,
  email_followup: (name) => `You followed up with ${name}`,
  linkedin_note: (name) => `You invited ${name} on LinkedIn`,
  linkedin_applied: (name) => `You messaged ${name} on LinkedIn`,
  linkedin_open: (name) => `You messaged ${name} on LinkedIn`,
  x: (name) => `You wrote to ${name} on X`,
};

export async function markMessage(db: Db, userId: string, messageId: string, sent: boolean) {
  const [updated] = await db
    .update(message)
    .set({ sentAt: sent ? new Date() : null })
    .where(and(ownMessage(userId, messageId), sent ? isNull(message.sentAt) : isNotNull(message.sentAt)))
    .returning();
  if (!updated) return null;
  const [to] = await db.select().from(contact).where(eq(contact.id, updated.contactId));
  if (sent) await addEvent(db, to!.targetId, SENT[updated.kind](to!.name));
  return { message: updated, contact: to! };
}
