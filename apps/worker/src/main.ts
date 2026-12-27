import { hostname } from "node:os";
import { Claude } from "./claude.ts";
import { configPath, rawConfig, readConfig, writeConfig, type Config } from "./config.ts";
import { Hub, HubError, pair } from "./hub.ts";
import { FormDesk } from "./forms/desk.ts";
import { runLoop } from "./loop.ts";

const HELP = `Applier worker: runs your companies through Claude on this laptop.

  pnpm worker connect <website> <code>   Connect this laptop and start (get the code from Settings)
  pnpm worker start                      Start again later. Leave this window open
  pnpm worker doctor                     Check that everything is ready
`;

const [command, ...args] = process.argv.slice(2);
const log = (message: string) => console.log(`${new Date().toLocaleTimeString()}  ${message}`);

const isLocal = (url: URL) => ["localhost", "127.0.0.1"].includes(url.hostname) || url.hostname.endsWith(".localhost");

async function connect(address?: string, code?: string) {
  if (!address || !code) throw new Error("Use: pnpm worker connect <website> <code>");
  const url = new URL(/^https?:\/\//.test(address) ? address : `https://${address}`);
  if (url.protocol !== "https:" && !isLocal(url)) throw new Error("The website address must start with https://");
  const { token, userName } = await pair(url.origin, code, hostname().slice(0, 60) || "Laptop");
  writeConfig({ hubUrl: url.origin, token });
  console.log(`Connected to ${url.host} as ${userName}. This starts it now; later, use: pnpm worker start`);
}

async function start() {
  const config = readConfig();
  if (!config) throw new Error("This laptop is not connected yet. Get a code from Settings on the website.");
  log(`Working for ${new URL(config.hubUrl).host}. Leave this window open; Ctrl+C stops it.`);
  await work(config, stopSignal());
}

function stopSignal() {
  const stop = new AbortController();
  const end = () => {
    if (!stop.signal.aborted) log("Stopping. Anything unfinished goes back in the queue.");
    stop.abort();
  };
  for (const name of ["SIGINT", "SIGTERM", "disconnect"]) process.once(name, end);
  return stop.signal;
}

/** Checking often costs nothing when the website is on this computer. */
const LOCAL_POLL_MS = 3000;

async function work(config: Config, signal: AbortSignal) {
  const hub = new Hub(config.hubUrl, config.token);
  const claude = new Claude(config.billing);
  const desk = new FormDesk({ claude, onSubmitted: (targetId, proof) => hub.submitted(targetId, proof) });
  const ended = new AbortController();
  const shared = { hub, claude, desk, models: config, log, signal: AbortSignal.any([signal, ended.signal]), pollMs: isLocal(new URL(config.hubUrl)) ? LOCAL_POLL_MS : undefined };
  const loops = (["claude", "forms"] as const).map((lane) => runLoop({ ...shared, lane }));
  try {
    await Promise.all(loops);
  } finally {
    // One stopping, such as when this laptop is disconnected, stops the other.
    ended.abort();
    await Promise.allSettled(loops);
    await desk.dispose();
  }
}

/**
 * Run by `pnpm start` next to the website. Waits for this computer to be connected in Settings, and follows along
 * when it is connected to someone else.
 */
async function serve() {
  const stop = stopSignal();
  let refused: string | null | undefined;
  while (!stop.aborted) {
    const raw = rawConfig();
    if (!raw || raw === refused) {
      if (!raw && refused === undefined) log("Waiting. Open Settings on the website and choose Use this computer.");
      refused = raw;
      await pause(1000);
      continue;
    }
    refused = undefined;
    const changed = new AbortController();
    const watch = setInterval(() => rawConfig() !== raw && changed.abort(), 1000);
    try {
      await work(readConfig()!, AbortSignal.any([stop, changed.signal]));
    } catch (error) {
      // Disconnected in Settings. Connecting again writes a new file, which is what this now waits for.
      if (!(error instanceof HubError)) throw error;
      log(error.message);
      refused = raw;
    } finally {
      clearInterval(watch);
    }
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function doctor() {
  const config = readConfig();
  const claude = await new Claude(config?.billing ?? "plan").check();
  console.log(`Claude Code   ${claude.ready ? "ready" : "NOT READY"}: ${claude.detail}`);
  console.log(`Website       ${config ? `connected to ${config.hubUrl}` : "NOT CONNECTED"}`);
  console.log(`Settings      ${configPath}`);
  if (!claude.ready || !config) process.exitCode = 1;
}

// Last, so that everything above exists by the time it runs.
try {
  if (command === "connect") {
    await connect(args[0], args[1]);
    await start();
  } else if (command === "start") await start();
  else if (command === "serve") await serve();
  else if (command === "doctor") await doctor();
  else console.log(HELP);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
