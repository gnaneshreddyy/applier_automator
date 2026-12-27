import type { ApplicationResult, AtsKind, ChosenRole, FormState, JobType, LevelId, MessageKind, Research, RoleId } from "@applier/shared";
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Every table has row level security switched on with no policies. The hub connects as the table owner,
 * which is exempt, so nothing changes for it. It matters on hosts like Supabase that also publish tables
 * over a public REST API: that route sees no rows.
 */

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => at("created_at").notNull().defaultNow();
const updatedAt = () =>
  at("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({ dataType: () => "bytea" });

// --- Accounts (shape set by Better Auth) -----------------------------------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}).enableRLS();

const ownerId = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: at("expires_at").notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: ownerId(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("session_user").on(t.userId)],
).enableRLS();

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: ownerId(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: at("access_token_expires_at"),
    refreshTokenExpiresAt: at("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user").on(t.userId)],
).enableRLS();

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}).enableRLS();

export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
}).enableRLS();

// --- One-time codes --------------------------------------------------------

/** Invites, laptop pairing and Telegram linking. Only a hash is stored. */
export type CodePurpose = "invite" | "pair_worker" | "link_telegram";

export const oneTimeCode = pgTable("one_time_code", {
  hash: text("hash").primaryKey(),
  purpose: text("purpose").$type<CodePurpose>().notNull(),
  userId: ownerId(),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
  createdAt: createdAt(),
}).enableRLS();

// --- What the person tells us about themselves -----------------------------

export const profile = pgTable("profile", {
  userId: ownerId().primaryKey(),
  fullName: text("full_name"),
  contactEmail: text("contact_email"),
  phone: text("phone"),
  location: text("location"),
  linkedinUrl: text("linkedin_url"),
  xUrl: text("x_url"),
  githubUrl: text("github_url"),
  websiteUrl: text("website_url"),
  about: text("about"),
  education: text("education"),
  skills: text("skills"),
  /** Chosen from the list in packages/shared, most wanted first. */
  roles: text("roles").array().$type<RoleId[]>().notNull().default([]),
  levels: text("levels").array().$type<LevelId[]>().notNull().default([]),
  targetLocations: text("target_locations"),
  workAuthorization: text("work_authorization"),
  availability: text("availability"),
  compensation: text("compensation"),
  writingSamples: text("writing_samples"),
  /** Set when the person finishes or skips the first-run questions. */
  setupDoneAt: at("setup_done_at"),
  updatedAt: updatedAt(),
}).enableRLS();

/** Answers reused across application forms. */
export const savedAnswer = pgTable(
  "saved_answer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("saved_answer_user").on(t.userId)],
).enableRLS();

export const document = pgTable(
  "document",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    kind: text("kind").$type<"master_resume">().notNull(),
    filename: text("filename").notNull(),
    size: integer("size").notNull(),
    bytes: bytea("bytes").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("document_one_master").on(t.userId, t.kind)],
).enableRLS();

// --- Connections -----------------------------------------------------------

export const telegramLink = pgTable("telegram_link", {
  userId: ownerId().primaryKey(),
  chatId: bigint("chat_id", { mode: "number" }).notNull().unique(),
  username: text("username"),
  /** When due follow-ups were last listed here, so it happens once a day at most. */
  remindedAt: at("reminded_at"),
  createdAt: createdAt(),
}).enableRLS();

/** Telegram redelivers updates it thinks were missed; this makes handling them once possible. */
export const telegramUpdate = pgTable("telegram_update", {
  updateId: bigint("update_id", { mode: "number" }).primaryKey(),
  createdAt: createdAt(),
}).enableRLS();

export const worker = pgTable(
  "worker",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    lastSeenAt: at("last_seen_at"),
    claudeReady: boolean("claude_ready"),
    claudeDetail: text("claude_detail"),
    createdAt: createdAt(),
  },
  (t) => [index("worker_user").on(t.userId)],
).enableRLS();

// --- The pipeline ----------------------------------------------------------

/**
 * queued -> researching -> writing -> ready, or no_openings | not_found | failed on the way, with needs_input
 * when something has to be asked. The rest are set by the person, and work that runs later never changes those.
 */
export const targetStatuses = [
  "queued",
  "researching",
  "needs_input",
  "writing",
  "ready",
  "no_openings",
  "not_found",
  "failed",
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "closed",
] as const;
export type TargetStatus = (typeof targetStatuses)[number];

export const target = pgTable(
  "target",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    companyName: text("company_name").notNull(),
    companyKey: text("company_key").notNull(),
    roleHint: text("role_hint"),
    instructions: text("instructions"),
    rawText: text("raw_text").notNull(),
    source: text("source").$type<"web" | "telegram">().notNull(),
    status: text("status").$type<TargetStatus>().notNull().default("queued"),
    website: text("website"),
    careersUrl: text("careers_url"),
    ats: text("ats").$type<AtsKind>(),
    summary: text("summary"),
    research: jsonb("research").$type<Research>(),
    researchedAt: at("researched_at"),
    /** The role everything is written for. Null when nothing open fits. */
    role: jsonb("role").$type<ChosenRole>(),
    application: jsonb("application").$type<ApplicationResult>(),
    /** Where filling in the company's own form has got to. Null before it starts. */
    form: jsonb("form").$type<FormState>(),
    appliedAt: at("applied_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("target_user_updated").on(t.userId, t.updatedAt), index("target_user_key").on(t.userId, t.companyKey)],
).enableRLS();

/** Someone at the company worth writing to. */
export const contact = pgTable(
  "contact",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    targetId: uuid("target_id")
      .notNull()
      .references(() => target.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    title: text("title").notNull(),
    why: text("why"),
    /** What the person knows or pasted about them. */
    notes: text("notes"),
    profileUrl: text("profile_url"),
    sourceUrl: text("source_url"),
    email: text("email"),
    /** "likely" follows the company's usual pattern and has not been confirmed. */
    emailKind: text("email_kind").$type<"published" | "likely" | "typed">(),
    origin: text("origin").$type<"research" | "added">().notNull(),
    position: integer("position").notNull().default(0),
    /** Whether messages should be written for them. */
    wanted: boolean("wanted").notNull().default(false),
    acceptedAt: at("accepted_at"),
    repliedAt: at("replied_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("contact_target").on(t.targetId, t.position), index("contact_user").on(t.userId)],
).enableRLS();

export const message = pgTable(
  "message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    kind: text("kind").$type<MessageKind>().notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    flags: jsonb("flags").$type<string[]>().notNull(),
    /** Rewritten by the person, so it shows how they really write. */
    edited: boolean("edited").notNull().default(false),
    sentAt: at("sent_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("message_one_per_kind").on(t.contactId, t.kind), index("message_user").on(t.userId)],
).enableRLS();

export const targetEvent = pgTable(
  "target_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    targetId: uuid("target_id")
      .notNull()
      .references(() => target.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("target_event_target").on(t.targetId, t.createdAt)],
).enableRLS();

export type JobStatus = "queued" | "running" | "waiting" | "done" | "failed" | "cancelled";

export const job = pgTable(
  "job",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    targetId: uuid("target_id")
      .notNull()
      .references(() => target.id, { onDelete: "cascade" }),
    type: text("type").$type<JobType>().notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    runAfter: at("run_after").notNull().defaultNow(),
    /** Changes on every claim, so a worker that lost its lease cannot report over the new one. */
    leaseId: uuid("lease_id"),
    leaseUntil: at("lease_until"),
    workerId: uuid("worker_id").references(() => worker.id, { onDelete: "set null" }),
    note: text("note"),
    /** What the worker is doing this minute. */
    activity: text("activity"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("job_claimable").on(t.userId, t.status, t.runAfter),
    // One live job of each kind per company at a time.
    uniqueIndex("job_one_live_per_kind")
      .on(t.targetId, t.type)
      .where(sql`status in ('queued', 'running', 'waiting')`),
  ],
).enableRLS();

export const question = pgTable(
  "question",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    targetId: uuid("target_id")
      .notNull()
      .references(() => target.id, { onDelete: "cascade" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => job.id, { onDelete: "cascade" }),
    prompt: text("prompt").notNull(),
    options: jsonb("options").$type<string[]>().notNull(),
    status: text("status").$type<"open" | "answered" | "withdrawn">().notNull().default("open"),
    answer: text("answer"),
    telegramMessageId: bigint("telegram_message_id", { mode: "number" }),
    createdAt: createdAt(),
    answeredAt: at("answered_at"),
  },
  (t) => [index("question_user_status").on(t.userId, t.status), index("question_job").on(t.jobId)],
).enableRLS();
