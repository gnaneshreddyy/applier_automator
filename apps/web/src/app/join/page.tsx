import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { AuthPage } from "@/components/auth-page";
import { currentUser } from "@/server/session";

export const metadata: Metadata = { title: "Create an account" };

export default async function JoinPage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  if (await currentUser()) redirect("/");
  const { code } = await searchParams;
  return (
    <AuthPage title="Create your account" intro="Your companies, profile and answers are visible only to you.">
      <AuthForm mode="join" code={typeof code === "string" ? code : ""} />
      <p className="text-muted mt-6 text-sm">
        Already have one?{" "}
        <a className="link text-ink" href="/login">
          Sign in
        </a>
      </p>
    </AuthPage>
  );
}
