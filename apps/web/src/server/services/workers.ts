import type { ClaimRequest } from "@applier/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { user, worker } from "../db/schema.ts";
import { consumeCode, newToken, sha256 } from "./codes.ts";

/** Workers check in at least every 30 seconds, so this allows for a couple of missed ones. */
const ONLINE_WINDOW_MS = 100_000;

export type WorkerState = "online" | "claude_not_ready" | "offline";

export function workerState(w: { lastSeenAt: Date | null; claudeReady: boolean | null }, now = Date.now()): WorkerState {
  if (!w.lastSeenAt || now - w.lastSeenAt.getTime() > ONLINE_WINDOW_MS) return "offline";
  return w.claudeReady ? "online" : "claude_not_ready";
}

export async function pairWorker(db: Db, code: string, name: string) {
  return db.transaction(async (tx) => {
    const userId = await consumeCode(tx, "pair_worker", code);
    if (!userId) return null;
    const token = newToken();
    await tx.insert(worker).values({ userId, name, tokenHash: sha256(token) });
    const [owner] = await tx.select({ name: user.name }).from(user).where(eq(user.id, userId));
    return { token, userName: owner!.name };
  });
}

export async function authenticateWorker(db: Db, authorization: string | null) {
  const token = authorization?.match(/^Bearer ([\w-]{20,100})$/)?.[1];
  if (!token) return null;
  const [found] = await db.select().from(worker).where(eq(worker.tokenHash, sha256(token)));
  return found ?? null;
}

export async function recordCheckIn(db: Db, workerId: string, claude: ClaimRequest["claude"]) {
  await db
    .update(worker)
    .set({ lastSeenAt: new Date(), claudeReady: claude.ready, claudeDetail: claude.detail })
    .where(eq(worker.id, workerId));
}

export async function listWorkers(db: Db, userId: string) {
  const rows = await db.select().from(worker).where(eq(worker.userId, userId)).orderBy(desc(worker.createdAt));
  return rows.map((w) => ({
    id: w.id,
    name: w.name,
    lastSeenAt: w.lastSeenAt,
    claudeDetail: w.claudeDetail,
    state: workerState(w),
    /** Just connected, and about to check in for the first time. */
    isNew: !w.lastSeenAt && Date.now() - w.createdAt.getTime() < 60_000,
  }));
}

export async function removeWorker(db: Db, userId: string, workerId: string) {
  await db.delete(worker).where(and(eq(worker.id, workerId), eq(worker.userId, userId)));
}

/** The best state any of the person's laptops is in, or null if none is connected. */
export async function fleetState(db: Db, userId: string): Promise<WorkerState | null> {
  const states = (await listWorkers(db, userId)).map((w) => w.state);
  if (!states.length) return null;
  return states.includes("online") ? "online" : states.includes("claude_not_ready") ? "claude_not_ready" : "offline";
}
