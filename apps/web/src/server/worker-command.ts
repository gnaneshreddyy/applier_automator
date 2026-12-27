import { resolve } from "node:path";
import { env } from "./env.ts";

/** True when the website runs on the same computer it is opened from. */
export function isLocalSite() {
  const { hostname } = new URL(env().APP_URL);
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".localhost");
}

/** The website knows its own folder when it runs locally, so there the command works from any folder. */
export function workerCommand(args: string) {
  if (!isLocalSite()) return `pnpm worker ${args}`;
  return `pnpm --dir "${resolve(/* turbopackIgnore: true */ process.cwd(), "../..")}" worker ${args}`;
}
