import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const envFile = fileURLToPath(new URL("../.env.local", import.meta.url));

export function loadLocalEnv() {
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}
