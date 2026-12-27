"use client";

import { useActionState, useEffect, useRef } from "react";
import { addPerson, savePersonEmail } from "@/app/actions";
import { FieldError } from "./form";

export function AddPerson({ targetId }: { targetId: string }) {
  const [state, submit, pending] = useActionState(addPerson.bind(null, targetId), {});
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (state.ok && box.current) box.current.open = false;
  }, [state]);
  const field = (name: string, label: string, placeholder: string) => (
    <div>
      <label htmlFor={`person-${name}`} className="text-sm font-medium">
        {label}
      </label>
      <input id={`person-${name}`} name={name} className="input mt-1" placeholder={placeholder} autoComplete="off" aria-invalid={state.errors?.[name] ? true : undefined} />
      <FieldError id={`person-${name}-error`}>{state.errors?.[name]}</FieldError>
    </div>
  );
  return (
    <details ref={box} className="mt-3">
      <summary className="w-fit text-sm font-medium">Add someone you found</summary>
      <form action={submit} className="panel mt-3 space-y-3 p-4">
        {field("name", "Name", "Priya Nair")}
        {field("title", "What they do there", "Backend engineer, payments")}
        {field("profileUrl", "LinkedIn or X link", "linkedin.com/in/...")}
        <div>
          <label htmlFor="person-notes" className="text-sm font-medium">
            Anything to mention
          </label>
          <textarea id="person-notes" name="notes" rows={3} className="input mt-1" placeholder="Same college, their talk on Kafka, or paste their About section" />
        </div>
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "Adding" : "Add and write to them"}
        </button>
      </form>
    </details>
  );
}

export function PersonEmail({ contactId, email }: { contactId: string; email: string | null }) {
  const [state, submit, pending] = useActionState(savePersonEmail.bind(null, contactId), {});
  return (
    <form action={submit} className="mt-2" key={email}>
      <label htmlFor={`email-${contactId}`} className="sr-only">
        Their work email
      </label>
      <div className="flex max-w-md gap-2">
        <input id={`email-${contactId}`} name="email" type="email" className="input" defaultValue={email ?? ""} placeholder="name@company.com" autoComplete="off" />
        <button type="submit" className="btn-quiet" disabled={pending}>
          {pending ? "Saving" : "Save"}
        </button>
      </div>
      <FieldError id={`email-${contactId}-error`}>{state.errors?.email}</FieldError>
    </form>
  );
}
