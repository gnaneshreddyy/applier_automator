import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connectPostgres } from "../src/server/db/client.ts";
import { loadLocalEnv } from "./load-env.ts";

loadLocalEnv();
const url = process.env.DATABASE_URL;
if (!url) {
  if (process.env.VERCEL) {
    console.error("DATABASE_URL is not set. Add it in the Vercel project settings.");
    process.exit(1);
  }
  console.log("No DATABASE_URL: the embedded development database migrates itself on start.");
  process.exit(0);
}

const { db, close } = await connectPostgres(url, { max: 1 });
await migrate(db, { migrationsFolder: "./drizzle" });
await close();
console.log("Database is up to date.");
