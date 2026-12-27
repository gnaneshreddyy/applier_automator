import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Everything Applier needs on one computer, in one window: website, worker and, with a bot token, Telegram. */
const root = fileURLToPath(new URL("..", import.meta.url));
const web = join(root, "apps/web");
const say = (message: string) => console.log(`\n${message}`);

const modified = (path: string): number => {
  if (!existsSync(path)) return 0;
  const info = statSync(path);
  return info.isDirectory() ? Math.max(0, ...readdirSync(path).map((name) => modified(join(path, name)))) : info.mtimeMs;
};
const newest = (...paths: string[]) => Math.max(...paths.map((path) => modified(join(root, path))));

function run(what: string, command: string, cwd = root) {
  say(what);
  const { status } = spawnSync(command, { cwd, stdio: "inherit", shell: true });
  if (status) {
    console.error(`\nThat didn't work, so Applier stopped. The reason is above.`);
    process.exit(1);
  }
}

if (!existsSync(join(web, "node_modules")) || newest("pnpm-lock.yaml") > newest("node_modules/.modules.yaml")) {
  run("Getting what Applier needs. This happens once, and after updates.", "pnpm install --frozen-lockfile || npx --yes pnpm@11.9.0 install --frozen-lockfile");
}
const envFile = join(web, ".env.local");
if (!existsSync(envFile)) run("Creating your settings.", "node apps/web/scripts/init-env.ts");
process.loadEnvFile(envFile);

const url = new URL(process.env.APP_URL || "http://localhost:3000");
const answers = async () => {
  try {
    return (await fetch(new URL("/login", url), { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
};
const openBrowser = () => {
  if (process.argv.includes("--no-open")) return;
  const [command, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", url.href]] as const : process.platform === "darwin" ? ["open", [url.href]] as const : ["xdg-open", [url.href]] as const;
  spawn(command, [...args], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
};
if (await answers()) {
  say(`Applier is already running at ${url.origin}`);
  openBrowser();
  process.exit(0);
}

const sources = ["apps/web/src", "apps/web/public", "apps/web/drizzle", "apps/web/assets", "apps/web/next.config.ts", "apps/web/package.json", "packages/shared/src"];
if (newest(...sources) > newest("apps/web/.next/BUILD_ID")) run("Preparing the website. This takes a minute, and only happens after an update.", "node node_modules/next/dist/bin/next build", web);

const children = new Set<ChildProcess>();
/** Each is connected to this program, and ends when the connection does, even if this window is just closed. */
function keepRunning(script: string, args: string[], cwd: string) {
  const preload = pathToFileURL(join(root, "scripts/exit-with-parent.mjs")).href;
  const isWorker = script.includes("worker");
  // The worker finishes up by itself when disconnected, so that a half-done job goes back in the queue.
  const child = spawn(process.execPath, [...(isWorker ? [] : ["--import", preload]), script, ...args], { cwd, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  children.add(child);
  child.on("exit", () => children.delete(child));
  return child;
}

const site = keepRunning(join(web, "node_modules/next/dist/bin/next"), ["start", "--hostname", url.hostname, "--port", url.port || "3000"], web);
site.on("exit", (code) => {
  if (!stopping) console.error(`\nThe website stopped${code ? " because of the problem above" : ""}.`);
  stop(code ?? 0);
});

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.connected) child.disconnect();
  setTimeout(() => process.exit(code), children.size ? 1500 : 0);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

for (let attempt = 0; attempt < 60 && !stopping && !(await answers()); attempt++) await new Promise((resolve) => setTimeout(resolve, 500));
if (!stopping) {
  keepRunning(join(root, "apps/worker/src/main.ts"), ["serve"], root);
  if (process.env.TELEGRAM_BOT_TOKEN) keepRunning(join(web, "scripts/telegram-dev.ts"), [], web);
  say(`Applier is running at ${url.origin}\nLeave this window open. Closing it, or pressing Ctrl+C, stops Applier.\n`);
  openBrowser();
}
