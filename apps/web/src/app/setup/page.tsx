import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDb } from "@/server/db/client";
import { getProfile, getResumeInfo, isSetupDone } from "@/server/services/profile";
import { requireUser } from "@/server/session";
import { SetupWizard } from "./wizard";

export const metadata: Metadata = { title: "Set up" };

export default async function SetupPage() {
  const user = await requireUser();
  const db = await getDb();
  const [profile, resume, done] = await Promise.all([getProfile(db, user.id), getResumeInfo(db, user.id), isSetupDone(db, user.id)]);
  if (done) redirect("/profile");
  const values = { ...profile, fullName: profile.fullName ?? user.name, contactEmail: profile.contactEmail ?? user.email };
  return <SetupWizard firstName={user.name.split(" ")[0]!} values={values} resumeName={resume?.filename ?? null} />;
}
