import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/server/db/client";
import { env } from "@/server/env";
import { sha256 } from "@/server/services/codes";
import { telegram } from "@/server/telegram/api";
import { handleUpdate, telegramUpdateSchema } from "@/server/telegram/handle-update";

/** Telegram sends the secret we registered with the webhook, which proves the update is really from it. */
export async function POST(request: Request) {
  const tg = telegram();
  const secret = env().TELEGRAM_WEBHOOK_SECRET;
  const sent = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!tg || !secret || !timingSafeEqual(Buffer.from(sha256(sent)), Buffer.from(sha256(secret)))) {
    return new Response(null, { status: 401 });
  }
  const update = telegramUpdateSchema.safeParse(await request.json().catch(() => null));
  // Always 200 after this point: Telegram redelivers on errors, and a poisoned update would block the rest.
  if (update.success) {
    try {
      await handleUpdate(await getDb(), tg, update.data);
    } catch (error) {
      console.error("Telegram update failed:", (error as Error).message);
    }
  }
  return new Response(null, { status: 200 });
}
