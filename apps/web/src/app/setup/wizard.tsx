"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { completeSetup, readResume } from "@/app/actions";
import { Submit } from "@/components/form";
import { ProfileSectionForm, ResumeInput, type ProfileValues } from "@/components/profile-form";
import { profileSections } from "@/profile-sections";
import type { ProfileField } from "@/server/services/profile";

interface Props {
  firstName: string;
  values: ProfileValues;
  resumeName: string | null;
}

/** The resume comes first, because most of the other answers can be read from it. */
const PARTS = profileSections.length + 1;

export function SetupWizard({ firstName, values, resumeName }: Props) {
  const [step, setStep] = useState(0);
  const [fromResume, setFromResume] = useState<readonly ProfileField[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const section = profileSections[step - 1];
  const isDone = step >= PARTS;

  useEffect(() => {
    if (!moved.current) return;
    window.scrollTo({ top: 0 });
    heading.current?.focus();
  }, [step]);
  const go = (to: number) => {
    moved.current = true;
    setStep(to);
  };

  const title = step === 0 ? "Start with your resume" : (section?.title ?? "That's everything about you");
  const intro =
    step === 0
      ? "Your contact details, links, experience, education and skills are read from it, so you only check them and add what's missing."
      : section?.intro;

  return (
    <main className="mx-auto max-w-xl px-4 pt-8 pb-16 sm:pt-14">
      <div className="mb-8">
        <p className="text-muted text-sm">
          {step === 0 ? `Hi ${firstName}. ` : ""}
          Part {Math.min(step + 1, PARTS)} of {PARTS}. Each part is saved as you go.
        </p>
        <div className="mt-3 flex gap-1.5" aria-hidden>
          {Array.from({ length: PARTS }, (_, index) => (
            <span key={index} className={`h-1.5 flex-1 rounded-full ${index < step ? "bg-ink" : index === step ? "bg-move" : "bg-rule"}`} />
          ))}
        </div>
      </div>

      <h1 ref={heading} tabIndex={-1} className="outline-none">
        {title}
      </h1>
      {intro && <p className="text-muted mt-1.5 mb-7">{intro}</p>}

      {step === 0 && (
        <ResumeStep
          current={resumeName}
          onRead={(filled) => {
            setFromResume(filled);
            go(1);
          }}
          onSkip={() => go(1)}
        />
      )}

      {section && (
        <ProfileSectionForm
          key={section.id}
          section={section}
          values={values}
          fromResume={fromResume}
          onSaved={() => go(step + 1)}
          footer={(state, pending) => (
            <div className="pt-2">
              {state.errors && <p className="text-bad mb-3 text-sm">{state.message}</p>}
              <div className="flex flex-wrap gap-3">
                <button type="submit" className="btn" disabled={pending}>
                  {pending ? "Saving" : "Save and continue"}
                </button>
                <button type="button" className="btn-quiet" onClick={() => go(step - 1)}>
                  Back
                </button>
              </div>
            </div>
          )}
        />
      )}

      {isDone ? (
        <>
          <p className="text-muted mt-1.5">
            You can change any of it later under Profile. Settings shows whether your laptop is ready to do the research, and connects Telegram.
          </p>
          <form action={completeSetup} className="mt-7">
            <Submit pendingText="Opening">Go to my companies</Submit>
          </form>
        </>
      ) : (
        <form action={completeSetup} className="border-rule mt-10 border-t pt-5">
          <p className="text-muted text-sm">
            Short on time? The more you fill in, the better each application gets, but{" "}
            <button type="submit" className="link text-ink">
              you can finish this later
            </button>
            .
          </p>
        </form>
      )}
    </main>
  );
}

interface ResumeStepProps {
  current: string | null;
  onRead: (filled: readonly ProfileField[]) => void;
  onSkip: () => void;
}

function ResumeStep({ current, onRead, onSkip }: ResumeStepProps) {
  const [state, submit, pending] = useActionState(readResume, {});
  const [hasFile, setHasFile] = useState(false);
  const read = useRef(onRead);
  read.current = onRead;
  const isUnreadable = state.ok && !state.readable;

  useEffect(() => {
    if (state.ok && state.readable) read.current(state.filled ?? []);
  }, [state]);

  return (
    <form action={submit} onReset={(event) => event.preventDefault()} className="space-y-5">
      {/* Nothing has been typed yet, and a second upload means the first was the wrong file. */}
      <input type="hidden" name="replace" value="yes" />
      {current && (
        <p>
          You uploaded{" "}
          <a className="link" href="/api/resume">
            {current}
          </a>
          .
        </p>
      )}
      <ResumeInput current={current} error={state.errors?.resume} onPick={setHasFile} />
      {isUnreadable && <p role="alert">{state.message}</p>}
      <div className="flex flex-wrap gap-3 pt-2">
        <button type="submit" className="btn" disabled={pending || (!hasFile && !current)}>
          {pending ? "Reading it" : "Read my resume"}
        </button>
        <button type="button" className="btn-quiet" onClick={onSkip}>
          {isUnreadable || current ? "Continue" : "Fill it in myself"}
        </button>
      </div>
    </form>
  );
}
