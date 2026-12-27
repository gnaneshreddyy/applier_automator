import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema.ts";

/** Common to the embedded database used in development and a hosted Postgres. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS = "./drizzle";

/** For hosted Postgres. `prepare: false` because transaction poolers (Supabase, Neon) reject prepared statements. */
export async function connectPostgres(url: string, options: { max: number }) {
  const { default: postgres } = await import("postgres");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const client = postgres(url, {
    prepare: false,
    max: options.max,
    idle_timeout: 20,
    // The driver connects unencrypted unless told otherwise, and this carries personal data across the internet.
    ...(needsEncryption(url) && { ssl: "require" }),
  });
  return { db: drizzle(client, { schema }), close: () => client.end() };
}

/** An `sslmode` in the address is a deliberate choice, so it wins. */
export function needsEncryption(url: string) {
  const { hostname, searchParams } = new URL(url);
  return !["localhost", "127.0.0.1", "[::1]"].includes(hostname) && !searchParams.has("sslmode");
}

/** Postgres compiled to WebAssembly: nothing to install, and the same SQL as production. */
export async function connectEmbedded(dataDir?: string) {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  if (dataDir) {
    const { lockFolder, backUpBeforeUpdate } = await import("./embedded-files.ts");
    await lockFolder(dataDir);
    await backUpBeforeUpdate(dataDir, MIGRATIONS);
  }
  const db = drizzle(new PGlite(dataDir), { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db as Db;
}

export const localDataDir = () => process.env.APPLIER_DATA_DIR || "./.data/pg";

// Survives hot reloads, which would otherwise open the embedded database twice.
const globals = globalThis as { applierDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  // Building runs many copies of the site at once, and none of them has any business with real data.
  if (process.env.NEXT_PHASE === "phase-production-build") throw new Error("The database must not be opened while building.");
  globals.applierDb ??= open().catch((error) => {
    globals.applierDb = undefined;
    throw error;
  });
  return globals.applierDb;
}

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) return (await connectPostgres(url, { max: 5 })).db as Db;
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set. Add it in the Vercel project settings.");
  return connectEmbedded(localDataDir());
}
