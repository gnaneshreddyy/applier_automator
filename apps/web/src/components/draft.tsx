"use client";

import { useState, type ReactNode } from "react";
import { markMessageSent, saveApplicationText, saveMessage } from "@/app/actions";
import type { ApplicationPart } from "@/server/services/application";
import { FieldError } from "./form";

/** Text that saves when you leave the box. A newer version from the server replaces it only if it was not touched. */
function useDraft(saved: string, save: (text: string) => Promise<{ error?: string }>) {
  const [base, setBase] = useState(saved);
  const [text, setText] = useState(saved);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string>();
  if (saved !== base) {
    setBase(saved);
    if (text === base) setText(saved);
  }
  async function flush() {
    if (text === base) return true;
    setState("saving");
    const result = await save(text).catch(() => ({ error: "Couldn't save. Check your connection." }));
    setError(result.error);
    setState(result.error ? "idle" : "saved");
    if (!result.error) setBase(text);
    return !result.error;
  }
  const edit = (value: string) => {
    setText(value);
    setState("idle");
  };
  return { text, edit, flush, state, error };
}

export function CopyButton({ text, before, children = "Copy", className = "btn-quiet" }: { text: string; before?: () => Promise<unknown>; children?: ReactNode; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      // First, while the click still counts as permission to use the clipboard.
      await navigator.clipboard.writeText(text);
      setState("copied");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("failed");
    }
    await before?.();
  }
  return (
    <button type="button" className={className} onClick={copy}>
      {state === "copied" ? "Copied" : state === "failed" ? "Select it and copy" : children}
    </button>
  );
}

interface AnswerProps {
  targetId: string;
  part: ApplicationPart;
  value: string;
  label: string;
  /** Bullets sit close together and do not each need a button. */
  compact?: boolean;
  placeholder?: string;
}

export function ApplicationText({ targetId, part, value, label, compact, placeholder }: AnswerProps) {
  const draft = useDraft(value, (text) => saveApplicationText(targetId, part, text));
  return (
    <div>
      <textarea aria-label={label} className={`input ${compact ? "py-1.5 text-sm" : ""}`} rows={compact ? 1 : 2} value={draft.text} placeholder={placeholder} onChange={(e) => draft.edit(e.target.value)} onBlur={draft.flush} />
      <FieldError id={`${label}-error`}>{draft.error}</FieldError>
      {!compact && (
        <div className="mt-2 flex items-center gap-3">
          {draft.text && <CopyButton text={draft.text} before={draft.flush} />}
          <Saved state={draft.state} />
        </div>
      )}
    </div>
  );
}

const Saved = ({ state }: { state: "idle" | "saving" | "saved" }) => (
  <span role="status" className="text-muted text-sm">
    {state === "saving" ? "Saving" : state === "saved" ? "Saved" : ""}
  </span>
);

interface MessageProps {
  id: string;
  title: string;
  hint?: string;
  subject: string | null;
  body: string;
  flags: string[];
  sent: string | null;
  /** The most characters the place it is pasted into takes. */
  limit?: number;
  hasSubject?: boolean;
  /** Where it gets sent from. `gmail` fills in the message; `page` is only opened, so the text is copied first. */
  open?: { kind: "gmail"; to: string; from: string } | { kind: "page"; url: string; label: string };
}

export function MessageDraft({ id, title, hint, subject: savedSubject, body, flags, sent, limit, hasSubject, open }: MessageProps) {
  const [subject, setSubject] = useState(savedSubject ?? "");
  const [busy, setBusy] = useState(false);
  const draft = useDraft(body, (text) => saveMessage(id, { subject: hasSubject ? subject : null, body: text }));
  const isOver = Boolean(limit && draft.text.length > limit);

  const saveSubject = () => subject !== (savedSubject ?? "") && saveMessage(id, { subject, body: draft.text });
  async function mark(isSent: boolean) {
    setBusy(true);
    try {
      if (!isSent || (await draft.flush())) await markMessageSent(id, isSent);
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <details className="border-rule border-t pt-3">
        <summary className="text-sm">
          <span className="font-medium">{title}</span> <span className="text-muted">sent {sent}</span>
        </summary>
        <p className="mt-2 max-w-prose text-sm whitespace-pre-line">{draft.text}</p>
        <button type="button" className="link text-muted mt-2 text-sm" onClick={() => mark(false)} disabled={busy}>
          I haven&apos;t sent this
        </button>
      </details>
    );
  }

  return (
    <div className="border-rule border-t pt-3">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-sm font-medium">{title}</h4>
        {limit && <span className={`text-sm tabular-nums ${isOver ? "text-bad font-medium" : "text-muted"}`}>{`${draft.text.length} / ${limit}`}</span>}
      </div>
      {hint && <p className="text-muted mt-0.5 text-sm">{hint}</p>}
      {hasSubject && <input aria-label={`Subject of the ${title.toLowerCase()}`} className="input mt-2" value={subject} onChange={(e) => setSubject(e.target.value)} onBlur={saveSubject} />}
      <textarea aria-label={title} className="input mt-2" rows={3} value={draft.text} onChange={(e) => draft.edit(e.target.value)} onBlur={draft.flush} />
      <FieldError id={`${id}-error`}>{draft.error}</FieldError>
      {flags.length > 0 && (
        <ul className="text-move mt-2 space-y-0.5 text-sm">
          {flags.map((flag) => (
            <li key={flag}>{flag}</li>
          ))}
        </ul>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {open?.kind === "gmail" && (
          <a className="btn" href={gmailLink(open.from, open.to, subject, draft.text)} target="_blank" rel="noreferrer" onClick={() => void draft.flush()}>
            Open in Gmail
          </a>
        )}
        {open?.kind === "page" && (
          <a className="btn" href={open.url} target="_blank" rel="noreferrer" onClick={() => void navigator.clipboard.writeText(draft.text).catch(() => {})}>
            {open.label}
          </a>
        )}
        <CopyButton text={draft.text} before={draft.flush} />
        <button type="button" className="btn-quiet" onClick={() => mark(true)} disabled={busy || isOver}>
          {busy ? "Saving" : "Mark as sent"}
        </button>
        <Saved state={draft.state} />
      </div>
    </div>
  );
}

/** Opens a filled-in draft in the right Google account. Nothing is sent until they press Send there. */
const gmailLink = (from: string, to: string, subject: string, body: string) =>
  `https://mail.google.com/mail/?${new URLSearchParams({ authuser: from, view: "cm", fs: "1", to, su: subject, body })}`;
