import { z } from "zod";

const blankIsMissing = (value: unknown) => (value === "" ? undefined : value);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankIsMissing, schema.optional());

const schema = z.object({
  /** Any Postgres. Left out in development, where an embedded database is used instead. */
  DATABASE_URL: optional(z.string()),
  APP_URL: z.preprocess(blankIsMissing, z.url().default("http://localhost:3000")),
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters. Run `pnpm configure`."),
  /** Lets the very first account be created. Useless once that account exists. */
  SETUP_CODE: z.string().min(12, "SETUP_CODE must be at least 12 characters. Run `pnpm configure`."),
  TELEGRAM_BOT_TOKEN: optional(z.string()),
  TELEGRAM_WEBHOOK_SECRET: optional(z.string().regex(/^[\w-]{16,256}$/)),
  /** Only changed in tests, to point at a fake Telegram. */
  TELEGRAM_API_BASE: z.preprocess(blankIsMissing, z.url().default("https://api.telegram.org")),
});

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // Names and reasons only: values may be secrets.
    const problems = parsed.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Environment is not set up correctly:\n${problems.join("\n")}`);
  }
  return (cached = parsed.data);
}
