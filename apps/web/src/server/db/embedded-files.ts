import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

/**
 * Two programs writing to one embedded database corrupt it. Holding a named pipe is a lock the system releases by
 * itself however the program ends, so a crash never leaves the database locked.
 */
export async function lockFolder(dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  const name = `applier-${createHash("sha256").update(resolve(dataDir).toLowerCase()).digest("hex").slice(0, 24)}`;
  const address = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
  if (await listen(address)) return;
  if (process.platform !== "win32" && !(await answers(address))) {
    // Elsewhere the socket is a file that outlives a crash. Nobody answers on it, so it is a leftover.
    rmSync(address, { force: true });
    if (await listen(address)) return;
  }
  throw new Error("Applier is already running on this computer. Close the other window first.");
}

const listen = (address: string) =>
  new Promise<boolean>((done, fail) => {
    const server = createServer((socket) => socket.destroy());
    server.once("error", (error: NodeJS.ErrnoException) => (["EADDRINUSE", "EACCES"].includes(error.code ?? "") ? done(false) : fail(error)));
    server.listen(address, () => {
      server.unref();
      done(true);
    });
  });

const answers = (address: string) =>
  new Promise<boolean>((done) => {
    const socket = createConnection(address, () => (socket.destroy(), done(true)));
    socket.once("error", () => done(false));
  });

const KEEP = 3;

/** An update that changes the database is copied first, so it can be put back by hand if it goes wrong. */
export async function backUpBeforeUpdate(dataDir: string, migrations: string) {
  if (!existsSync(join(dataDir, "PG_VERSION"))) return null;
  const { entries } = JSON.parse(readFileSync(join(migrations, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite(dataDir);
  let applied = 0;
  try {
    applied = (await pg.query<{ n: number }>("select count(*)::int as n from drizzle.__drizzle_migrations")).rows[0]!.n;
  } catch {
    return null; // Nothing was ever set up in it.
  } finally {
    await pg.close();
  }
  if (applied >= entries.length) return null;

  const folder = join(dirname(resolve(dataDir)), "backups");
  const prefix = `${basename(dataDir)}-`;
  mkdirSync(folder, { recursive: true });
  const copy = join(folder, `${prefix}${new Date().toISOString().replace(/[:.]/g, "-")}`);
  cpSync(dataDir, copy, { recursive: true });
  const old = readdirSync(folder).filter((name) => name.startsWith(prefix)).sort().slice(0, -KEEP);
  for (const name of old) rmSync(join(folder, name), { recursive: true, force: true });
  return copy;
}
