import { beforeAll, describe, expect, it } from "vitest";
import { createAuth, INVITE_HEADER } from "../src/server/auth.ts";
import type { Db } from "../src/server/db/client.ts";
import { user } from "../src/server/db/schema.ts";
import { createCode } from "../src/server/services/codes.ts";
import { testDb } from "./helpers.ts";

let db: Db;
let auth: ReturnType<typeof createAuth>;
beforeAll(async () => {
  db = await testDb();
  await db.delete(user); // The setup code only works on an empty site.
  auth = createAuth(db);
});

let ip = 1;
const post = (path: string, body: object, code?: string) =>
  auth.handler(
    new Request(`https://applier.test/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://applier.test",
        "x-forwarded-for": `10.0.0.${ip}`,
        ...(code && { [INVITE_HEADER]: code }),
      },
      body: JSON.stringify(body),
    }),
  );
const signUp = (email: string, code?: string, password = "a-long-password") =>
  post("/sign-up/email", { name: "Asha", email, password }, code);

describe("accounts", () => {
  it("are created by the setup code once, then only by invite", async () => {
    expect((await signUp("no-code@example.test")).status).toBe(403);
    expect((await signUp("bad-code@example.test", "nope-nope-nope")).status).toBe(403);
    expect((await signUp("first@example.test", "test-setup-code")).status).toBe(200);
    expect((await signUp("second@example.test", "test-setup-code")).status).toBe(403);

    ip++;
    const [owner] = await db.select().from(user);
    const invite = await createCode(db, owner!.id, "invite");
    // A rejected form gives the invite back.
    expect((await signUp("second@example.test", invite, "short")).status).toBe(400);
    expect((await signUp("second@example.test", invite)).status).toBe(200);
    // Twice, because a refusal must not make the used invite valid again.
    expect((await signUp("third@example.test", invite)).status).toBe(403);
    expect((await signUp("third@example.test", invite)).status).toBe(403);
    expect(await db.select().from(user)).toHaveLength(2);
  });

  it("limits password guessing", async () => {
    ip++;
    const statuses = [];
    for (let i = 0; i < 10; i++) {
      statuses.push((await post("/sign-in/email", { email: "first@example.test", password: `wrong-password-${i}` })).status);
    }
    expect(statuses[0]).toBe(401);
    expect(statuses.at(-1)).toBe(429);
  });
});
