import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { timingSafeEqual } from "node:crypto";
import type { Db } from "./db/client.ts";
import { getDb } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import { env } from "./env.ts";
import { consumeCode, releaseCode, sha256 } from "./services/codes.ts";

export const INVITE_HEADER = "x-invite-code";

export function createAuth(db: Db) {
  const { APP_URL, AUTH_SECRET } = env();
  return betterAuth({
    appName: "Applier",
    baseURL: APP_URL,
    secret: AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 200 },
    session: { expiresIn: 60 * 60 * 24 * 60, updateAge: 60 * 60 * 24 },
    rateLimit: {
      enabled: true,
      // Kept in the database because serverless functions do not share memory.
      storage: "database",
      modelName: "rateLimit",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 8 },
        "/sign-up/email": { window: 60, max: 8 },
      },
    },
    // Accounts are by invitation: this holds a person's phone number, resume and job search.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return;
        const code = ctx.headers?.get(INVITE_HEADER) ?? "";
        if (await isFirstAccount(db, code)) return;
        if (await consumeCode(db, "invite", code)) return;
        throw new APIError("FORBIDDEN", { message: "That invite code is wrong, expired or already used." });
      }),
      after: createAuthMiddleware(async (ctx) => {
        // A typo in the form should not cost the person their invite. FORBIDDEN is our own refusal above:
        // that code was never spent by this request, so releasing it would revive a used one.
        const { returned } = ctx.context;
        if (ctx.path === "/sign-up/email" && returned instanceof APIError && returned.status !== "FORBIDDEN") {
          await releaseCode(db, ctx.headers?.get(INVITE_HEADER) ?? "");
        }
      }),
    },
    plugins: [nextCookies()],
  });
}

/** The setup code creates one account, the first, and never works again. */
async function isFirstAccount(db: Db, code: string) {
  const matches = timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(sha256(env().SETUP_CODE)));
  if (!matches) return false;
  const existing = await db.select({ id: schema.user.id }).from(schema.user).limit(1);
  return existing.length === 0;
}

let cached: Promise<ReturnType<typeof createAuth>> | undefined;
export function getAuth() {
  return (cached ??= getDb()
    .then(createAuth)
    .catch((error) => {
      cached = undefined;
      throw error;
    }));
}
