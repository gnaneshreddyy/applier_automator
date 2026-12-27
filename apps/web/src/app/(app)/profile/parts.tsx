"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { readResume, removeAnswer, saveAnswer, type ResumeState } from "@/app/actions";
import { ConfirmSubmit, FieldError } from "@/components/form";
import { listFields, ProfileSectionForm, ResumeInput, type ProfileValues } from "@/components/profile-form";
import type { ProfileSection } from "@/profile-sections";
import type { ProfileField } from "@/server/services/profile";

interface SectionsProps {
  sections: ProfileSection[];
  values: ProfileValues;
  resumeName: string | null;
}

export function ProfileSections({ sections, values, resumeName }: SectionsProps) {
  const [edited, setEdited] = useState<readonly string[]>([]);
  const [reading, setReading] = useState<{ at?: number; filled: readonly ProfileField[] }>({ filled: [] });
  const setIsEdited = (id: string, isEdited: boolean) =>
    setEdited((current) => (current.includes(id) === isEdited ? current : isEdited ? [...current, id] : current.filter((e) => e !== id)));

  return (
    <>
      <ResumePanel current={resumeName} hasUnsaved={edited.length > 0} onRead={(state) => setReading({ at: state.at, filled: state.filled ?? [] })} />
      {sections.map((section) => {
        const wasFilled = section.fields.some((field) => reading.filled.includes(field.name));
        return (
          <SectionPanel
            // Fields keep what is typed in them, so ones the resume filled in have to start again from the saved answers.
            key={`${section.id}-${wasFilled ? reading.at : ""}`}
            section={section}
            values={values}
            fromResume={reading.filled}
            isEdited={edited.includes(section.id)}
            setIsEdited={(isEdited) => setIsEdited(section.id, isEdited)}
          />
        );
      })}
    </>
  );
}

function ResumePanel({ current, hasUnsaved, onRead }: { current: string | null; hasUnsaved: boolean; onRead: (state: ResumeState) => void }) {
  const [state, submit, pending] = useActionState(readResume, {});
  const [hasFile, setHasFile] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const read = useRef(onRead);
  read.current = onRead;

  useEffect(() => {
    if (!state.ok) return;
    setHasFile(false);
    form.current?.reset();
    read.current(state);
  }, [state]);

  return (
    <section className="panel p-4 sm:p-6">
      <h2 className="text-lg">Resume</h2>
      <p className="text-muted mt-0.5 mb-5">
        {current ? (
          <>
            <a className="link text-ink" href="/api/resume">
              {current}
            </a>{" "}
            is saved. Tailored versions will start from it.
          </>
        ) : (
          "Your full, current one. Your answers below can be filled in from it, and tailored versions will start from it."
        )}
      </p>
      <form ref={form} action={submit} className="space-y-4">
        <ResumeInput current={current} error={state.errors?.resume} onPick={setHasFile} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn" disabled={pending || hasUnsaved || (!current && !hasFile)}>
            {pending ? "Reading it" : hasFile ? "Upload and fill in empty answers" : "Fill in empty answers from it"}
          </button>
          {(current || hasFile) && !hasUnsaved && (
            <ConfirmSubmit confirm="Yes, replace them" cancel="Keep mine" name="replace" value="yes">
              Replace my answers with it
            </ConfirmSubmit>
          )}
        </div>
        <p role="status" className="text-sm">
          {hasUnsaved
            ? "Save your changes below first."
            : state.ok && !pending && (state.message ?? `Filled in ${listFields(state.filled ?? [])}. Check them below.`)}
        </p>
      </form>
    </section>
  );
}

interface PanelProps {
  section: ProfileSection;
  values: ProfileValues;
  fromResume: readonly ProfileField[];
  isEdited: boolean;
  setIsEdited: (isEdited: boolean) => void;
}

function SectionPanel({ section, values, fromResume, isEdited, setIsEdited }: PanelProps) {
  return (
    <section className="panel p-4 sm:p-6">
      <h2 className="text-lg">{section.title}</h2>
      <p className="text-muted mt-0.5 mb-5">{section.intro}</p>
      <ProfileSectionForm
        section={section}
        values={values}
        fromResume={fromResume}
        onEdit={() => setIsEdited(true)}
        onSaved={() => setIsEdited(false)}
        footer={(state, pending) => (
          <div className="flex items-center gap-3">
            <button type="submit" className="btn" disabled={pending}>
              {pending ? "Saving" : "Save"}
            </button>
            <p role="status" className={`text-sm ${state.errors ? "text-bad" : "text-muted"}`}>
              {pending ? "" : isEdited && !state.errors ? "Not saved yet" : state.message}
            </p>
          </div>
        )}
      />
    </section>
  );
}

export function SavedAnswers({ answers }: { answers: { id: string; question: string; answer: string }[] }) {
  const [state, submit, pending] = useActionState(saveAnswer, {});
  return (
    <section className="panel p-4 sm:p-6">
      <h2 className="text-lg">Answers to reuse</h2>
      <p className="text-muted mt-0.5 mb-5">For questions forms keep asking, such as how you heard about them or your notice period.</p>
      {answers.length > 0 && (
        <ul className="divide-rule mb-6 divide-y">
          {answers.map((a) => (
            <li key={a.id} className="py-3 first:pt-0">
              <p className="font-medium">{a.question}</p>
              <p className="mt-0.5 whitespace-pre-line">{a.answer}</p>
              <form action={removeAnswer.bind(null, a.id)} className="mt-2">
                <ConfirmSubmit confirm="Delete this answer">Delete</ConfirmSubmit>
              </form>
            </li>
          ))}
        </ul>
      )}
      <form action={submit} className="space-y-4">
        <div>
          <label htmlFor="question" className="font-medium">
            Question
          </label>
          <input id="question" name="question" className="input mt-1.5" autoComplete="off" aria-invalid={state.errors?.question ? true : undefined} />
          <FieldError id="question-error">{state.errors?.question}</FieldError>
        </div>
        <div>
          <label htmlFor="answer" className="font-medium">
            Your answer
          </label>
          <textarea id="answer" name="answer" rows={3} className="input mt-1.5" aria-invalid={state.errors?.answer ? true : undefined} />
          <FieldError id="answer-error">{state.errors?.answer}</FieldError>
        </div>
        <button type="submit" className="btn-quiet" disabled={pending}>
          {pending ? "Adding" : "Add answer"}
        </button>
      </form>
    </section>
  );
}
