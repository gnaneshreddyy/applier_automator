import { heartbeatRequest } from "@applier/shared";
import { heartbeat } from "@/server/services/jobs";
import { recordCheckIn } from "@/server/services/workers";
import { asWorker, problem } from "@/server/worker-route";

export const POST = async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  return asWorker(request, heartbeatRequest, async ({ db, worker, body }) => {
    await recordCheckIn(db, worker.id, { ready: true, detail: "Working" });
    const stillOurs = await heartbeat(db, worker, id, body.leaseId, body.activity);
    return stillOurs ? Response.json({ ok: true }) : problem(409, "This job is no longer assigned to this laptop.");
  });
};
