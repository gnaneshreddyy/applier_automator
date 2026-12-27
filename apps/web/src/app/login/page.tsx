import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { AuthPage } from "@/components/auth-page";
import { currentUser } from "@/server/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  return (
    <AuthPage title="Sign in" intro="One company at a time, done properly.">
      <AuthForm mode="login" />
      <p className="text-muted mt-6 text-sm">
        New here? You need an invite link from someone who already uses this site, or the setup code if you&apos;re the first.{" "}
        <a className="link text-ink" href="/join">
          Create an account
        </a>
      </p>
    </AuthPage>
  );
}
