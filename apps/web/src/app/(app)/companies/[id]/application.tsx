import { resumeChanges, type ApplicationResult } from "@applier/shared";
import { markCompany, rewriteCompany } from "@/app/actions";
import { ApplicationText } from "@/components/draft";
import { ConfirmSubmit, Submit } from "@/components/form";
import { plural } from "@/format";
import { getDb } from "@/server/db/client";
import { factsAbout } from "@/server/services/facts";
import type { getTarget } from "@/server/services/targets";
import { Fold, Out, Part } from "./parts";

type Company = NonNullable<Awaited<ReturnType<typeof getTarget>>>;
interface Props {
  target: Company;
  canStart: boolean;
}

const HAVE = { yes: "You have this", partly: "Partly", no: "Missing" };

export async function Application({ target: t, canStart }: Props) {
  const { role, application: a } = t;
  if (!role) return null;
  if (!a) {
    return (
      <Part id="application" title="Your application">
        <div className="panel p-4">
          <p>
            For <Out href={role.url}>{role.title}</Out>
          </p>
          {canStart ? (
            <form action={rewriteCompany.bind(null, t.id)} className="mt-3">
              <p className="text-muted mb-3 max-w-prose text-sm">Nothing is written yet. It needs a resume in your profile to work from.</p>
              <Submit pendingText="Starting">Write the resume and answers</Submit>
            </form>
          ) : (
            <p className="text-muted mt-1 text-sm">Your resume and answers for this role show up here.</p>
          )}
        </div>
      </Part>
    );
  }

  const missing = a.answers.filter((x) => x.onForm && !x.answer).length;
  const met = a.requirements.filter((r) => r.have === "yes").length;
  return (
    <Part id="application" title="Your application">
      <div className="panel divide-rule divide-y">
        <div className="p-4">
          <p className="font-medium">
            <Out href={role.url}>{role.title}</Out>
          </p>
          <p className="text-muted mt-0.5 text-sm">
            {[a.posting?.location ?? role.location, !a.posting && "The posting couldn't be read word for word, so check it against the page"].filter(Boolean).join(". ")}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a className="btn" href={`/api/companies/${t.id}/resume`}>
              Download resume
            </a>
            <Out href={role.url} className="btn-quiet">
              Open the job
            </Out>
            {t.status === "ready" && (
              <form action={markCompany.bind(null, t.id)}>
                <input type="hidden" name="status" value="applied" />
                <Submit className="btn-quiet" pendingText="Saving">
                  I applied
                </Submit>
              </form>
            )}
          </div>
        </div>

        {a.flags.length > 0 && (
          <div className="p-4">
            <p className="text-move text-sm font-medium">Worth a look before you send it</p>
            <ul className="mt-1.5 max-w-prose space-y-1 text-sm">
              {a.flags.map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          </div>
        )}

        <Fold title="Resume for this role" note="Edit any line">
          <Resume targetId={t.id} userId={t.userId} application={a} />
        </Fold>
        <Fold title="Cover note">
          <ApplicationText targetId={t.id} part={{ part: "cover" }} value={a.coverNote} label="Cover note" />
        </Fold>
        <Fold title="Questions on the form" note={missing ? <span className="text-move font-medium">{plural(missing, "needs", "need")} you</span> : a.answers.length} open={missing > 0}>
          {a.answers.length === 0 && <p className="text-muted text-sm">None that need writing.</p>}
          <ol className="space-y-5">
            {a.answers.map((answer, index) => {
              const options = a.posting?.questions.find((q) => q.label === answer.question)?.options ?? [];
              return (
                <li key={index}>
                  <p className="mb-1.5 max-w-prose text-sm font-medium">{answer.question}</p>
                  {options.length > 0 && options.length <= 8 && <p className="text-muted mb-1.5 text-sm">Choices: {options.join(", ")}</p>}
                  <ApplicationText targetId={t.id} part={{ part: "answer", index }} value={answer.answer ?? ""} label={answer.question} placeholder="Only you know this one. It's kept for the next form that asks." />
                  {!answer.onForm && <p className="text-muted mt-1 text-sm">Not on the form. They may ask later.</p>}
                </li>
              );
            })}
          </ol>
        </Fold>
        <Fold title="What they ask for" note={`${met} of ${a.requirements.length}`}>
          <ul className="space-y-3">
            {a.requirements.map((r) => (
              <li key={r.need} className="max-w-prose">
                <span className="font-medium">{r.need}</span>{" "}
                <span className={`text-sm font-medium ${r.have === "yes" ? "text-good" : "text-muted"}`}>{HAVE[r.have]}</span>
                {r.because && <p className="text-muted text-sm">{r.because}</p>}
              </li>
            ))}
          </ul>
        </Fold>
        {canStart && (
          <form action={rewriteCompany.bind(null, t.id)} className="p-4">
            <ConfirmSubmit confirm="Replace what's written" cancel="Keep this version">
              Write it again
            </ConfirmSubmit>
          </form>
        )}
      </div>
    </Part>
  );
}

async function Resume({ targetId, userId, application: a }: { targetId: string; userId: string; application: ApplicationResult }) {
  const { facts } = await factsAbout(await getDb(), userId);
  const { reworded, leftOut } = resumeChanges(a.resume, facts);
  return (
    <div className="space-y-5">
      <p className="text-muted max-w-prose text-sm">Your name and contact details are added from your profile when you download it.</p>
      {a.resume.sections.map((section, s) => (
        <div key={section.title}>
          <h3 className="text-muted border-rule mb-2 border-b pb-1 text-sm font-semibold">{section.title}</h3>
          {section.entries.map((entry, e) => (
            <div key={entry.title + e} className="mb-3">
              <p className="text-sm font-medium">{[entry.title, entry.subtitle].filter(Boolean).join(", ")}</p>
              {entry.dates && <p className="text-muted text-sm">{entry.dates}</p>}
              <div className="mt-1.5 space-y-1.5">
                {entry.bullets.map((bullet, b) => (
                  <ApplicationText key={b} compact targetId={targetId} part={{ part: "bullet", section: s, entry: e, bullet: b }} value={bullet.text} label={`${entry.title}, line ${b + 1}`} />
                ))}
              </div>
            </div>
          ))}
          {section.lines.map((line) => (
            <p key={line.text} className="text-sm">
              {line.label && <span className="font-medium">{line.label}: </span>}
              {line.text}
            </p>
          ))}
        </div>
      ))}
      {(reworded.length > 0 || leftOut.length > 0) && (
        <details>
          <summary className="w-fit text-sm font-medium">
            Compare with your own resume: {reworded.length} reworded, {leftOut.length} left out
          </summary>
          <ul className="mt-3 max-w-prose space-y-3 text-sm">
            {reworded.map((change) => (
              <li key={change.now}>
                {change.now}
                <span className="text-muted block">Was: {change.before}</span>
              </li>
            ))}
            {leftOut.map((text) => (
              <li key={text} className="text-muted">
                Left out: {text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const FIT = { strong: "Strong fit", possible: "Possible fit", weak: "Weak fit" };

export function Roles({ target: t, canStart }: Props) {
  const roles = t.research?.roles ?? [];
  return (
    <Part title="Open roles">
      {roles.length === 0 ? (
        <p className="text-muted">None of the open roles match what you&apos;re looking for.</p>
      ) : (
        <ul className="panel divide-rule divide-y">
          {roles.map((role) => (
            <li key={role.url + role.title} className="p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <Out href={role.url}>{role.title}</Out>
                <span className={`text-sm font-medium ${role.fit === "strong" ? "text-good" : "text-muted"}`}>{FIT[role.fit]}</span>
              </div>
              {role.location && <p className="text-muted text-sm">{role.location}</p>}
              <p className="mt-2 max-w-prose">{role.why}</p>
              {role.gaps && <p className="text-muted mt-1.5 max-w-prose text-sm">Gap: {role.gaps}</p>}
              {role.url === t.role?.url ? (
                <p className="text-muted mt-2 text-sm font-medium">Your application is for this one</p>
              ) : (
                canStart && (
                  <form action={rewriteCompany.bind(null, t.id)} className="mt-3">
                    <ConfirmSubmit name="role" value={role.url} confirm="Yes, write for this role" cancel="Keep the current one">
                      Apply for this one instead
                    </ConfirmSubmit>
                  </form>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </Part>
  );
}
