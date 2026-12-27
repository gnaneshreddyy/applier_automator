"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "@/auth-client";

type Props = { mode: "login" } | { mode: "join"; code: string };

export function AuthForm(props: Props) {
  const joining = props.mode === "join";
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const credentials = { email: text("email"), password: String(form.get("password") ?? "") };
    setBusy(true);
    setError(undefined);
    const { error: failure } = joining
      ? await authClient.signUp.email(
          { ...credentials, name: text("name") },
          { headers: { "x-invite-code": text("code") } },
        )
      : await authClient.signIn.email(credentials);
    if (!failure) {
      // A full load, so nothing rendered before signing in is reused.
      window.location.assign(joining ? "/setup" : "/");
      return;
    }
    setBusy(false);
    setError(explain(failure, joining));
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {joining && (
        <>
          <Input name="code" label="Invite code" defaultValue={props.code} autoComplete="off" />
          <Input name="name" label="Your name" autoComplete="name" />
        </>
      )}
      <Input name="email" label="Email" type="email" autoComplete="email" />
      <Input
        name="password"
        label="Password"
        type="password"
        minLength={joining ? 10 : undefined}
        hint={joining ? "At least 10 characters." : undefined}
        autoComplete={joining ? "new-password" : "current-password"}
      />
      <p role="alert" className="text-bad text-sm empty:hidden">
        {error}
      </p>
      <button type="submit" className="btn w-full" disabled={busy}>
        {busy ? "One moment" : joining ? "Create account" : "Sign in"}
      </button>
    </form>
  );
}

function explain(failure: { status: number; message?: string }, joining: boolean) {
  if (failure.status === 429) return "Too many tries. Wait a minute, then try again.";
  if (failure.status === 401) return "That email and password don't match.";
  if (failure.status === 0) return "Couldn't connect. Check your internet and try again.";
  return failure.message ?? (joining ? "The account couldn't be created." : "Couldn't sign in.");
}

function Input({
  label,
  hint,
  name,
  type = "text",
  ...rest
}: {
  label: string;
  hint?: string;
  name: string;
  type?: string;
  defaultValue?: string;
  minLength?: number;
  autoComplete?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="font-medium">
        {label}
      </label>
      <input {...rest} id={name} name={name} type={type} required className="input mt-1.5" aria-describedby={hint && `${name}-hint`} />
      {hint && (
        <p id={`${name}-hint`} className="text-muted mt-1 text-sm">
          {hint}
        </p>
      )}
    </div>
  );
}
