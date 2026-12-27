import { env } from "../src/server/env.ts";
import { callTelegram } from "../src/server/telegram/api.ts";
import { loadLocalEnv } from "./load-env.ts";

/** Telegram cannot reach localhost, so in development this fetches messages and hands them to the local site. */
loadLocalEnv();
const { APP_URL, TELEGRAM_WEBHOOK_SECRET } = env();
if (!TELEGRAM_WEBHOOK_SECRET) throw new Error("TELEGRAM_WEBHOOK_SECRET is not set. Run `pnpm configure`.");

const { url } = await callTelegram<{ url: string }>("getWebhookInfo");
if (url) {
  console.error(`This bot already delivers to ${new URL(url).host}. Use a second bot for development, so that site keeps working.`);
  process.exit(1);
}
const { username } = await callTelegram<{ username: string }>("getMe");
console.log(`Listening for messages to @${username}. Stop with Ctrl+C.`);

let offset = 0;
for (;;) {
  try {
    const updates = await callTelegram<{ update_id: number }[]>("getUpdates", {
      offset,
      timeout: 50,
      allowed_updates: ["message", "callback_query"],
    });
    for (const update of updates) {
      const response = await fetch(new URL("/api/telegram", APP_URL), {
        method: "POST",
        headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": TELEGRAM_WEBHOOK_SECRET },
        body: JSON.stringify(update),
      });
      if (!response.ok) throw new Error(`The local site answered ${response.status}`);
      offset = update.update_id + 1;
    }
  } catch (error) {
    console.error(`${(error as Error).message}. Trying again in 5 seconds.`);
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}
