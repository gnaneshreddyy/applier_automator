import { hashPassword } from "better-auth/crypto";
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { connectEmbedded, connectPostgres, localDataDir, type Db } from "../src/server/db/client.ts";
import { account, session, user } from "../src/server/db/schema.ts";
import { loadLocalEnv } from "./load-env.ts";

/** The site sends no email, so a forgotten password is reset by whoever runs it. */
loadLocalEnv();
const [email] = process.argv.slice(2);
if (!email) {
  console.error("Use: pnpm reset-password <email>");
  process.exit(1);
}
const url = process.env.DATABASE_URL;
const db = url ? ((await connectPostgres(url, { max: 1 })).db as Db) : await connectEmbedded(localDataDir());
const [found] = await db.select({ id: user.id }).from(user).where(eq(user.email, email.toLowerCase()));
if (found) {
  const password = randomBytes(12).toString("base64url");
  await db
    .update(account)
    .set({ password: await hashPassword(password) })
    .where(and(eq(account.userId, found.id), eq(account.providerId, "credential")));
  await db.delete(session).where(eq(session.userId, found.id));
  console.log(`New password for ${email}: ${password}\nThey have been signed out everywhere.`);
} else console.error("No account uses that email.");
process.exit(found ? 0 : 1);
