import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { worker } from "./db/schema.ts";
import { env } from "./env.ts";
import { createCode } from "./services/codes.ts";
import { authenticateWorker, pairWorker } from "./services/workers.ts";
import { isLocalSite } from "./worker-command.ts";

/** The worker's own settings file. When the website runs on the same computer, it can fill it in directly. */
const folder = () => process.env.APPLIER_HOME ?? join(homedir(), ".applier");
const settingsFile = () => join(folder(), "worker.json");

function readSettings(): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
}

export type ThisComputer = "remote" | "unused" | "mine" | "someone_else";

/** Whose companies the worker on this computer is doing. "remote" when the website runs somewhere else. */
export async function whoseComputer(db: Db, userId: string): Promise<ThisComputer> {
  if (!isLocalSite()) return "remote";
  if (!existsSync(settingsFile())) return "unused";
  const { token } = readSettings();
  const found = await authenticateWorker(db, `Bearer ${token}`);
  if (found) return found.userId === userId ? "mine" : "someone_else";
  // Connected to a site other than this one counts as in use; a connection removed here does not.
  return readSettings().hubUrl === new URL(env().APP_URL).origin ? "unused" : "someone_else";
}

/** Connects the worker on this computer to this account, in place of whoever it worked for. */
export async function useThisComputer(db: Db, userId: string) {
  if (!isLocalSite()) return;
  const settings = readSettings();
  const before = await authenticateWorker(db, `Bearer ${settings.token}`);
  const paired = await pairWorker(db, await createCode(db, userId, "pair_worker"), hostname().slice(0, 60) || "This computer");
  if (!paired) throw new Error("This computer could not be connected.");
  mkdirSync(folder(), { recursive: true });
  const next = { ...settings, hubUrl: new URL(env().APP_URL).origin, token: paired.token };
  writeFileSync(settingsFile(), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  if (before) await db.delete(worker).where(eq(worker.id, before.id));
}
