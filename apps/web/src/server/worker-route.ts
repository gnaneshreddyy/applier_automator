import type { z } from "zod";
import { getDb, type Db } from "./db/client.ts";
import { authenticateWorker } from "./services/workers.ts";

type Worker = NonNullable<Awaited<ReturnType<typeof authenticateWorker>>>;

export const problem = (status: number, error: string) => Response.json({ error }, { status });

export async function readJson<T extends z.ZodType>(request: Request, schema: T) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? (parsed.data as z.output<T>) : null;
}

/** Shared by every endpoint a paired laptop calls. */
export async function asWorker<T extends z.ZodType>(
  request: Request,
  schema: T,
  handle: (context: { db: Db; worker: Worker; body: z.output<T> }) => Promise<Response>,
) {
  const db = await getDb();
  const worker = await authenticateWorker(db, request.headers.get("authorization"));
  if (!worker) return problem(401, "This laptop is not connected. Connect it again from Settings.");
  const body = await readJson(request, schema);
  if (!body) return problem(400, "The request was not understood. Update the worker and try again.");
  return handle({ db, worker, body });
}
