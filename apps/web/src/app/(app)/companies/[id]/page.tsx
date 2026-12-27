import type { Research } from "@applier/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { z } from "zod";
import { markCompany, removeCompany, rerunCompany } from "@/app/actions";
import { AutoRefresh, ConfirmSubmit, Submit } from "@/components/form";
import { QuestionCard } from "@/components/question-card";
import { Status } from "@/components/status";
import { ago, day, hostOf } from "@/format";
import { isDue, type Step } from "@/next-steps";
import { getDb } from "@/server/db/client";
import { getProfile } from "@/server/services/profile";
import { getTarget, manualStatuses } from "@/server/services/targets";
import { requireUser } from "@/server/session";
import { statusGroup, statusLabel } from "@/status";
import { Application, Roles } from "./application";
import { FormPanel } from "./form-panel";
import { Out, Part } from "./parts";
import { People } from "./people";

const load = cache(async (id: string) => {
  const user = await requireUser();
  return z.uuid().safeParse(id).success ? getTarget(await getDb(), user.id, id) : null;
});

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await load((await params).id))?.companyName ?? "Not found" };
}

export default async function CompanyPage({ params }: Props) {
  const t = await load((await params).id);
  if (!t) notFound();
  const user = await requireUser();
  const from = (await getProfile(await getDb(), user.id)).contactEmail ?? user.email;
  const isWorking = statusGroup[t.status] === "working" || t.status === "needs_input" || t.live.length > 0;

  return (
    <>
      <AutoRefresh seconds={isWorking ? 5 : 30} />
      <Link href="/" className="text-muted text-sm font-medium hover:underline">
        ← Companies
      </Link>
      <header className="mt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1>{t.companyName}</h1>
          <Status status={t.status} />
        </div>
        {t.roleHint && <p className="text-muted mt-1">{t.roleHint}</p>}
        {t.summary && <p className="mt-3 max-w-prose">{t.summary}</p>}
        <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {t.careersUrl && <Out href={t.careersUrl}>Careers page</Out>}
          {t.website && <Out href={t.website}>{hostOf(t.website)}</Out>}
        </p>
        {t.instructions && (
          <p className="text-muted mt-3 max-w-prose text-sm whitespace-pre-line">
            You asked: {t.instructions}
          </p>
        )}
      </header>

      {[...t.live].sort((a, b) => Number(b.status === "running") - Number(a.status === "running")).map((j) => (
        <Working key={j.type} type={j.type} running={j.status === "running"} activity={j.activity} />
      ))}
      <Steps steps={t.steps} />

      {t.questions.length > 0 && (
        <div className="mt-6 space-y-3">
          {t.questions.map((q) => (
            <QuestionCard key={q.id} id={q.id} prompt={q.prompt} options={q.options} />
          ))}
        </div>
      )}

      {!isWorking && !t.research && (
        <div className="mt-6 flex flex-wrap gap-2">
          {t.status === "no_openings" && t.careersUrl && (
            <form action={rerunCompany.bind(null, t.id, "research")}>
              <Submit pendingText="Starting">Research anyway</Submit>
            </form>
          )}
          <form action={rerunCompany.bind(null, t.id, "lookup")}>
            <Submit className="btn-quiet" pendingText="Starting">
              {t.status === "failed" ? "Try again" : "Check again"}
            </Submit>
          </form>
        </div>
      )}

      {t.research && (
        <div className="mt-9 space-y-10">
          <FormPanel target={t} />
          <Application target={t} canStart={!isWorking} />
          <People target={t} contacts={t.contacts} from={from} isWriting={t.live.length > 0} />
          <Roles target={t} canStart={!isWorking} />
          <Findings research={t.research} at={t.researchedAt} />
        </div>
      )}
      {!t.research && isWorking && !t.questions.length && (
        <p className="panel text-muted mt-6 p-5">
          The research comes first, then your resume and messages for them. A thorough pass can take a while, so you can close this page.
        </p>
      )}

      <section className="border-rule mt-10 border-t pt-6">
        <h2>Where it stands</h2>
        <form action={markCompany.bind(null, t.id)} className="mt-3 flex max-w-md gap-2">
          <label htmlFor="status" className="sr-only">
            Set where this company stands
          </label>
          <select id="status" name="status" className="input" defaultValue={manualStatuses.find((s) => s === t.status) ?? "applied"} key={t.status}>
            {manualStatuses.map((status) => (
              <option key={status} value={status}>
                {statusLabel[status]}
              </option>
            ))}
          </select>
          <Submit className="btn-quiet" pendingText="Saving">
            Update
          </Submit>
        </form>
        <ol className="mt-5 space-y-2 text-sm">
          {t.events.map((event) => (
            <li key={event.id} className="flex justify-between gap-4">
              <span className="min-w-0 break-words">{event.message}</span>
              <time dateTime={event.createdAt.toISOString()} className="text-muted shrink-0 tabular-nums">
                {ago(event.createdAt)}
              </time>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex flex-wrap gap-2">
          {t.research && !isWorking && (
            <form action={rerunCompany.bind(null, t.id, "lookup")}>
              <Submit className="btn-quiet" pendingText="Starting">
                Research them again
              </Submit>
            </form>
          )}
          <form action={removeCompany.bind(null, t.id)}>
            <ConfirmSubmit confirm={`Delete ${t.companyName} and everything written for it`}>Delete</ConfirmSubmit>
          </form>
        </div>
      </section>
    </>
  );
}

const WORK = {
  find_careers: "Finding their careers page",
  research_company: "Researching them. This takes a few minutes",
  write_application: "Writing your resume and answers",
  write_outreach: "Writing to people there",
  fill_form: "Filling in their form",
  submit_form: "Sending your application",
};

function Working({ type, running, activity }: { type: keyof typeof WORK; running: boolean; activity?: string | null }) {
  return (
    <div className="panel mt-6 flex items-start gap-3 p-4" role="status">
      <span aria-hidden className={`bg-muted mt-1.5 size-2 shrink-0 rounded-full ${running ? "motion-safe:animate-pulse" : "opacity-40"}`} />
      <div className="min-w-0">
        <p className="font-medium">{running ? WORK[type] : `Next: ${WORK[type].toLowerCase()}`}</p>
        {running && activity && <p className="text-muted mt-0.5 text-sm break-words">{activity}</p>}
      </div>
    </div>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  const now = steps.filter((s) => isDue(s));
  const later = steps.filter((s) => !isDue(s));
  if (!steps.length) return null;
  return (
    <section className="mt-6">
      <h2 className="sr-only">What to do next</h2>
      {now.length > 0 && (
        <ol className="bg-move-fill text-move rounded-xl px-4 py-1.5">
          {now.slice(0, 4).map((step) => (
            <li key={step.text}>
              <a href={step.contactId ? `#person-${step.contactId}` : "#form"} className="flex min-h-10 items-center font-medium hover:underline">
                {step.text}
              </a>
            </li>
          ))}
          {now.length > 4 && <li className="py-1.5 text-sm">and {now.length - 4} more below</li>}
        </ol>
      )}
      {later.length > 0 && (
        <ul className="text-muted mt-2 space-y-0.5 px-4 text-sm">
          {later.slice(0, 3).map((step) => (
            <li key={step.text}>
              {step.text} on {day(step.due!)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Findings({ research: r, at }: { research: Research; at: Date | null }) {
  return (
    <>
      {r.angles.length > 0 && (
        <Part title="What you have in common">
          <Bullets items={r.angles} />
        </Part>
      )}
      {r.concerns.length > 0 && (
        <Part title="Worth knowing first">
          <Bullets items={r.concerns} />
        </Part>
      )}
      <Part title="The company">
        <p className="max-w-prose whitespace-pre-line">{r.overview}</p>
        {r.snapshot && <p className="text-muted mt-2 max-w-prose">{r.snapshot}</p>}
      </Part>
      {r.hiring && (
        <Part title="How they hire">
          <p className="max-w-prose whitespace-pre-line">{r.hiring}</p>
        </Part>
      )}
      {r.recent.length > 0 && (
        <Part title="Lately">
          <ul className="space-y-2.5">
            {r.recent.map((item) => (
              <li key={item.what} className="max-w-prose">
                {item.what}{" "}
                <span className="text-sm">
                  {item.when && <span className="text-muted">{item.when}, </span>}
                  <Out href={item.source}>{hostOf(item.source)}</Out>
                </span>
              </li>
            ))}
          </ul>
        </Part>
      )}
      {r.stack.length > 0 && (
        <Part title="What they build with">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {r.stack.map((item) => (
              <li key={item.name}>
                <Out href={item.source}>{item.name}</Out>
              </li>
            ))}
          </ul>
        </Part>
      )}
      {at && <p className="text-muted text-sm">Researched {ago(at)}. Check anything important at its source before you rely on it.</p>}
    </>
  );
}

const Bullets = ({ items }: { items: string[] }) => (
  <ul className="marker:text-muted max-w-prose list-disc space-y-1.5 pl-5">
    {items.map((item) => (
      <li key={item}>{item}</li>
    ))}
  </ul>
);
