"use client";

import { useActionState } from "react";
import { submitAnswer } from "@/app/actions";
import { FieldError } from "./form";

interface Props {
  id: string;
  prompt: string;
  options: string[];
  company?: string;
}

export function QuestionCard({ id, prompt, options, company }: Props) {
  const [state, submit, pending] = useActionState(submitAnswer.bind(null, id), {});
  const field = `answer-${id}`;
  return (
    <form action={submit} className="panel p-4 sm:p-5" aria-busy={pending}>
      {company && <p className="text-muted text-sm">{company}</p>}
      <p className="font-medium">{prompt}</p>
      {options.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {options.map((option) => (
            <button key={option} type="submit" name="option" value={option} disabled={pending} className="btn-quiet h-auto py-2 text-left whitespace-normal">
              {option}
            </button>
          ))}
        </div>
      )}
      <label htmlFor={field} className="text-muted mt-3 block text-sm">
        {options.length ? "Or in your own words" : "Your answer"}
      </label>
      <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
        <input
          id={field}
          name="answer"
          className="input"
          autoComplete="off"
          aria-invalid={state.errors ? true : undefined}
          aria-describedby={state.errors ? `${field}-error` : undefined}
        />
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "Sending" : "Answer"}
        </button>
      </div>
      <FieldError id={`${field}-error`}>{state.errors?.answer}</FieldError>
    </form>
  );
}
