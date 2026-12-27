"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { saveSection, type FormState } from "@/app/actions";
import { fieldLabel, type FieldSpec, type ProfileSection } from "@/profile-sections";
import type { ProfileField, ProfileInput } from "@/server/services/profile";
import { ChoiceField } from "./choice-field";
import { FieldError } from "./form";

export type ProfileValues = Partial<ProfileInput>;

interface Props {
  section: ProfileSection;
  values: ProfileValues;
  /** Fields the resume just filled in, marked so they get checked. */
  fromResume?: readonly ProfileField[];
  onEdit?: () => void;
  onSaved?: () => void;
  /** Buttons, given whether a save is under way and the last result. */
  footer: (state: FormState, pending: boolean) => ReactNode;
}

export function ProfileSectionForm({ section, values, fromResume = [], onEdit, onSaved, footer }: Props) {
  const [state, submit, pending] = useActionState(saveSection.bind(null, section.id), {});
  const form = useRef<HTMLFormElement>(null);
  const saved = useRef(onSaved);
  saved.current = onSaved;

  useEffect(() => {
    if (state.ok) saved.current?.();
    else if (state.errors) form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [state]);

  return (
    <form
      ref={form}
      noValidate
      action={submit}
      onInput={onEdit}
      // React empties a form after its action runs, which would throw away what was typed when one answer is rejected.
      onReset={(event) => event.preventDefault()}
      className="space-y-5"
    >
      {section.fields.map((field) => (
        <Field
          key={field.name}
          field={field}
          value={values[field.name]}
          error={state.errors?.[field.name]}
          isFromResume={fromResume.includes(field.name)}
          onEdit={onEdit}
        />
      ))}
      {footer(state, pending)}
    </form>
  );
}

interface FieldProps {
  field: FieldSpec;
  value: ProfileInput[ProfileField] | undefined;
  error?: string;
  isFromResume: boolean;
  onEdit?: () => void;
}

function Field({ field, value, error, isFromResume, onEdit }: FieldProps) {
  const { name, label, hint, placeholder } = field;
  const described = [hint && `${name}-hint`, error && `${name}-error`].filter(Boolean).join(" ") || undefined;
  const common = {
    id: name,
    name,
    defaultValue: typeof value === "string" ? value : "",
    placeholder,
    className: "input",
    "aria-invalid": error ? true : undefined,
    "aria-describedby": described,
  };
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={name} className="font-medium">
          {label}
        </label>
        {isFromResume && <span className="text-muted text-sm">From your resume</span>}
      </div>
      {hint && (
        <p id={`${name}-hint`} className="text-muted mt-0.5 text-sm">
          {hint}
        </p>
      )}
      <div className="mt-1.5">
        {field.type === "choice" ? (
          <ChoiceField
            id={name}
            options={field.options}
            max={field.max}
            ranked={field.ranked}
            placeholder={placeholder ?? ""}
            value={Array.isArray(value) ? value : []}
            invalid={error ? true : undefined}
            describedBy={described}
            onEdit={onEdit}
          />
        ) : field.type === "long" ? (
          // Grows with its text, so a filled-in answer can be read without scrolling inside a small box.
          <textarea {...common} rows={field.rows} style={{ minHeight: `calc(${field.rows ?? 3} * 1.5em + 1.25rem)` }} />
        ) : (
          // Links are typed without https:// often enough that the browser's own URL check gets in the way.
          <input
            {...common}
            type={field.type === "url" ? "text" : (field.type ?? "text")}
            inputMode={field.type === "url" ? "url" : undefined}
            autoComplete={field.autoComplete}
          />
        )}
      </div>
      <FieldError id={`${name}-error`}>{error}</FieldError>
    </div>
  );
}

export function ResumeInput({ current, error, onPick }: { current: string | null; error?: string; onPick?: (hasFile: boolean) => void }) {
  return (
    <div>
      <label htmlFor="resume" className="font-medium">
        {current ? "Replace it with another PDF" : "Resume, as a PDF up to 4 MB"}
      </label>
      <input
        id="resume"
        name="resume"
        type="file"
        accept="application/pdf,.pdf"
        onChange={(event) => onPick?.(Boolean(event.target.files?.length))}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "resume-error" : undefined}
        className="input file:bg-sunken file:text-ink mt-1.5 file:mr-3 file:rounded-md file:border-0 file:px-3 file:py-1.5 file:text-sm file:font-medium"
      />
      <FieldError id="resume-error">{error}</FieldError>
    </div>
  );
}

export const listFields = (fields: readonly ProfileField[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(fields.map((field) => fieldLabel(field)));
