import { submittedRequest } from "@applier/shared";
import { recordSubmitted } from "@/server/services/forms";
import { telegram } from "@/server/telegram/api";
import { notify } from "@/server/telegram/notify";
import { asWorker } from "@/server/worker-route";

/** The person sent a form themselves, in the window on their laptop. */
export const POST = (request: Request) =>
  asWorker(request, submittedRequest, async ({ db, worker, body }) => {
    const target = await recordSubmitted(db, worker.userId, body.targetId, body.proof);
    if (target) await notify(db, telegram(), [{ kind: "form", target }]);
    return Response.json({ ok: true });
  });
