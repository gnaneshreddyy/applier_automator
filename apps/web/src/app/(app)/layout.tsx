import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Nav } from "@/components/nav";
import { getDb } from "@/server/db/client";
import { isSetupDone } from "@/server/services/profile";
import { countOpenQuestions } from "@/server/services/questions";
import { requireUser } from "@/server/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const db = await getDb();
  if (!(await isSetupDone(db, user.id))) redirect("/setup");
  return (
    <>
      <Nav openQuestions={await countOpenQuestions(db, user.id)} />
      <main className="mx-auto max-w-3xl px-4 pt-6 pb-28 sm:pt-8 sm:pb-16">{children}</main>
    </>
  );
}
