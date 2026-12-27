import { finishRequest } from "@applier/shared";
import { finishJob } from "@/server/services/jobs";
import { telegram } from "@/server/telegram/api";
import { notify } from "@/server/telegram/notify";
import { asWorker, problem } from "@/server/worker-route";

export const POST = async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  return asWorker(request, finishRequest, async ({ db, worker, body }) => {
    const outcome = await finishJob(db, worker, id, body.leaseId, body.report);
    if (!outcome) return problem(409, "This job is no longer assigned to this laptop.");
    await notify(db, telegram(), outcome.notices);
    return Response.json({ ok: true });
  });
};
