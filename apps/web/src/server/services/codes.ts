import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { oneTimeCode, type CodePurpose } from "../db/schema.ts";

// No 0/O/1/I/L/U: these get read off a screen and typed.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 12;

const LIFETIME_MS: Record<CodePurpose, number> = {
  invite: 7 * 24 * 60 * 60_000,
  pair_worker: 15 * 60_000,
  link_telegram: 15 * 60_000,
};

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

const normalize = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Returns the code itself, which is never stored and cannot be shown again. */
export async function createCode(db: Db, userId: string, purpose: CodePurpose) {
  const code = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  await db.insert(oneTimeCode).values({
    hash: sha256(code),
    purpose,
    userId,
    expiresAt: new Date(Date.now() + LIFETIME_MS[purpose]),
  });
  return code.match(/.{4}/g)!.join("-");
}

/** Marks the code used and returns who created it, or null if it is wrong, expired or already used. */
export async function consumeCode(db: Db, purpose: CodePurpose, code: string) {
  const [row] = await db
    .update(oneTimeCode)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(oneTimeCode.hash, sha256(normalize(code))),
        eq(oneTimeCode.purpose, purpose),
        isNull(oneTimeCode.usedAt),
        gt(oneTimeCode.expiresAt, new Date()),
      ),
    )
    .returning({ userId: oneTimeCode.userId });
  return row?.userId ?? null;
}

/** Puts a code back when the step it was spent on did not go through. */
export async function releaseCode(db: Db, code: string) {
  await db.update(oneTimeCode).set({ usedAt: null }).where(eq(oneTimeCode.hash, sha256(normalize(code))));
}
