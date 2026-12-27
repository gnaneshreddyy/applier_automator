"use client";

import { useActionState, useEffect, useRef } from "react";
import { addCompany } from "@/app/actions";
import { FieldError } from "./form";

export function AddCompany() {
  const [state, submit, pending] = useActionState(addCompany, {});
  const notes = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (state.ok && notes.current) notes.current.open = false;
  }, [state]);
  return (
    <form action={submit}>
      <label htmlFor="company" className="font-medium">
        Which company next?
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id="company"
          name="company"
          className="input"
          placeholder="Stripe, or Stripe - backend intern"
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="go"
          aria-invalid={state.errors ? true : undefined}
          aria-describedby="company-result"
        />
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "Adding" : "Research"}
        </button>
      </div>
      <div id="company-result" role="status">
        <FieldError id="company-error">{state.errors?.company}</FieldError>
        {state.ok && <p className="text-muted mt-1.5 text-sm">{state.message}</p>}
      </div>
      <details ref={notes} className="mt-2">
        <summary className="text-muted w-fit text-sm">Add instructions</summary>
        <label htmlFor="notes" className="sr-only">
          Instructions for this company
        </label>
        <textarea id="notes" name="notes" rows={3} className="input mt-2" placeholder="Anything I should know or focus on for this one" />
      </details>
    </form>
  );
}
