import { claimRequest, PROTOCOL_VERSION } from "@applier/shared";
import { claimJob } from "@/server/services/jobs";
import { recordCheckIn } from "@/server/services/workers";
import { telegram } from "@/server/telegram/api";
import { notify, remind } from "@/server/telegram/notify";
import { asWorker, problem } from "@/server/worker-route";

export const POST = (request: Request) =>
  asWorker(request, claimRequest, async ({ db, worker, body }) => {
    if (body.protocol !== PROTOCOL_VERSION) {
      return problem(426, "This laptop is running a different version of Applier. Pull the latest code and restart it.");
    }
    await recordCheckIn(db, worker.id, body.claude);
    await remind(db, telegram(), worker.userId);
    if (!body.claude.ready) return Response.json({ job: null });
    const { job, notices } = await claimJob(db, worker, body.lane);
    await notify(db, telegram(), notices);
    return Response.json({ job });
  });
