import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "./auth.ts";

export const currentUser = cache(async () => {
  // First, because it tells the build that this page depends on who is asking, before anything opens the database.
  const sent = await headers();
  const session = await (await getAuth()).api.getSession({ headers: sent });
  return session?.user ?? null;
});

/** Every page and action starts with this. */
export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}
