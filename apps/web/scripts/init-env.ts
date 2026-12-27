import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { envFile } from "./load-env.ts";

if (existsSync(envFile)) {
  console.log("apps/web/.env.local already exists, so it was left alone.");
  process.exit(0);
}
const secret = () => randomBytes(32).toString("base64url");
writeFileSync(
  envFile,
  `# Local settings. Never commit this file.
AUTH_SECRET=${secret()}
# Type this on the sign-up page to create the first account.
SETUP_CODE=${randomBytes(9).toString("base64url")}

# From @BotFather. Leave empty to run without Telegram.
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=${secret()}

# Leave empty to use the embedded database in apps/web/.data.
DATABASE_URL=
`,
  { mode: 0o600 },
);
console.log("Created apps/web/.env.local. Your setup code for the first account is in it.");
