import { env } from "../src/server/env.ts";
import { callTelegram } from "../src/server/telegram/api.ts";
import { loadLocalEnv } from "./load-env.ts";

/** Run once per deployment: tells Telegram where to deliver messages and lists the bot's commands. */
loadLocalEnv();
const { APP_URL, TELEGRAM_WEBHOOK_SECRET } = env();
if (!APP_URL.startsWith("https://")) {
  console.error("APP_URL must be the https address of your deployed site. For local use, run `pnpm telegram:dev`.");
  process.exit(1);
}
if (!TELEGRAM_WEBHOOK_SECRET) {
  console.error("TELEGRAM_WEBHOOK_SECRET is not set.");
  process.exit(1);
}

await callTelegram("setMyCommands", {
  commands: [
    { command: "status", description: "Your companies" },
    { command: "questions", description: "Anything waiting on you" },
    { command: "help", description: "How to use this" },
    { command: "disconnect", description: "Unlink this chat" },
  ],
});
await callTelegram("setWebhook", {
  url: `${APP_URL.replace(/\/$/, "")}/api/telegram`,
  secret_token: TELEGRAM_WEBHOOK_SECRET,
  allowed_updates: ["message", "callback_query"],
});
const { username } = await callTelegram<{ username: string }>("getMe");
console.log(`@${username} now delivers to ${APP_URL}.`);
