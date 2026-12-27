"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { CodeState } from "@/app/actions";

export function Submit({ children, pendingText, className = "btn", ...props }: ComponentProps<"button"> & { pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <button {...props} type="submit" className={className} disabled={pending || props.disabled}>
      {pending && pendingText ? pendingText : children}
    </button>
  );
}

export function FieldError({ id, children }: { id: string; children?: ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} className="text-bad mt-1.5 text-sm">
      {children}
    </p>
  );
}

/** Asks once more in place, for things that cannot be undone. */
interface ConfirmProps {
  children: ReactNode;
  confirm: string;
  cancel?: string;
  /** Sent with the form when confirmed. */
  name?: string;
  value?: string;
}

export function ConfirmSubmit({ children, confirm, cancel = "Keep it", name, value }: ConfirmProps) {
  const [asking, setAsking] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const { pending } = useFormStatus();
  useEffect(() => {
    if (asking) confirmRef.current?.focus();
  }, [asking]);
  if (!asking) {
    return (
      <button type="button" className="btn-quiet" onClick={() => setAsking(true)}>
        {children}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap gap-2">
      <button ref={confirmRef} type="submit" name={name} value={value} disabled={pending} className="btn-quiet text-bad">
        {confirm}
      </button>
      <button type="button" className="btn-quiet" onClick={() => setAsking(false)}>
        {cancel}
      </button>
    </span>
  );
}

/** Creates a one-time code when asked and shows it ready to copy. It cannot be shown again later. */
export function OneTimeValue({ create, action, note }: { create: () => Promise<CodeState>; action: string; note: string }) {
  const [value, setValue] = useState<string>();
  const [state, setState] = useState<"idle" | "busy" | "copied" | "failed">("idle");

  async function generate() {
    setState("busy");
    try {
      setValue((await create()).value);
      setState("idle");
    } catch {
      setState("failed");
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(value ?? "");
      setState("copied");
    } catch {
      setState("idle"); // The text is selectable, so it can still be copied by hand.
    }
  }

  if (!value) {
    return (
      <div>
        <button type="button" className="btn-quiet" onClick={generate} disabled={state === "busy"}>
          {action}
        </button>
        {state === "failed" && <FieldError id="code-error">That didn&apos;t work. Check your connection and try again.</FieldError>}
      </div>
    );
  }
  return (
    <div>
      <div className="bg-sunken flex items-center gap-2 rounded-lg p-2 pl-3">
        <code className="min-w-0 flex-1 text-sm break-all select-all">{value}</code>
        <button type="button" className="btn-quiet shrink-0" onClick={copy}>
          {state === "copied" ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="text-muted mt-2 text-sm">{note}</p>
    </div>
  );
}

/** Keeps the page current while it is being looked at. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => document.visibilityState === "visible" && router.refresh();
    const timer = setInterval(refresh, seconds * 1000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, seconds]);
  return null;
}
