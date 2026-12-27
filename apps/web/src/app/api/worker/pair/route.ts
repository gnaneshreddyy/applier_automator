import { pairRequest } from "@applier/shared";
import { getDb } from "@/server/db/client";
import { pairWorker } from "@/server/services/workers";
import { problem, readJson } from "@/server/worker-route";

export async function POST(request: Request) {
  const body = await readJson(request, pairRequest);
  if (!body) return problem(400, "Send a connection code and a name for this laptop.");
  const paired = await pairWorker(await getDb(), body.code, body.name);
  return paired ? Response.json(paired) : problem(403, "That code is wrong or has expired. Get a new one from Settings.");
}
