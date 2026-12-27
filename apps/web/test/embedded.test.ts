import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { backUpBeforeUpdate, lockFolder } from "../src/server/db/embedded-files.ts";

const folder = mkdtempSync(join(tmpdir(), "applier-db-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

it("opens the local database once at a time", async () => {
  const dir = join(folder, "locked");
  await lockFolder(dir);
  await expect(lockFolder(dir)).rejects.toThrow("already running");
  await lockFolder(join(folder, "another"));
});

it("copies the database only when an update is about to change it", async () => {
  const dir = join(folder, "pg");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  expect(await backUpBeforeUpdate(dir, "./drizzle")).toBeNull();
  const pg = new PGlite(dir);
  await migrate(drizzle(pg), { migrationsFolder: "./drizzle" });
  await pg.close();
  expect(await backUpBeforeUpdate(dir, "./drizzle")).toBeNull();

  const newer = join(folder, "newer");
  cpSync("./drizzle", newer, { recursive: true });
  const journal = join(newer, "meta", "_journal.json");
  const content = JSON.parse(readFileSync(journal, "utf8"));
  writeFileSync(journal, JSON.stringify({ ...content, entries: [...content.entries, {}] }));
  const copy = await backUpBeforeUpdate(dir, newer);
  expect(existsSync(join(copy!, "PG_VERSION"))).toBe(true);
}, 60_000);
