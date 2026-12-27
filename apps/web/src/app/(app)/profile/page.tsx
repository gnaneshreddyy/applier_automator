import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/server/db/client";
import { getProfile, getResumeInfo, listSavedAnswers } from "@/server/services/profile";
import { requireUser } from "@/server/session";
import { profileSections } from "@/profile-sections";
import { ProfileSections, SavedAnswers } from "./parts";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const user = await requireUser();
  const db = await getDb();
  const [profile, resume, answers] = await Promise.all([
    getProfile(db, user.id),
    getResumeInfo(db, user.id),
    listSavedAnswers(db, user.id),
  ]);
  return (
    <>
      <h1>Profile</h1>
      <p className="text-muted mt-1.5 max-w-prose">
        Everything written for {user.name} starts here, and only this account can see it. An account is for one person, with their own
        LinkedIn, resume and roles. For someone else,{" "}
        <Link className="link text-ink" href="/settings">
          create an invite in Settings
        </Link>
        .
      </p>
      <div className="mt-7 space-y-6">
        <ProfileSections sections={profileSections} values={profile} resumeName={resume?.filename ?? null} />
        <SavedAnswers answers={answers.map(({ id, question, answer }) => ({ id, question, answer }))} />
      </div>
    </>
  );
}
