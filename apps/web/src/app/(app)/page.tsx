import Link from "next/link";
import { AddCompany } from "@/components/add-company";
import { AutoRefresh } from "@/components/form";
import { Status } from "@/components/status";
import { ago, day, plural } from "@/format";
import { getDb } from "@/server/db/client";
import { getProfile, missingEssentials } from "@/server/services/profile";
import { countWaitingJobs, listTargets } from "@/server/services/targets";
import { listWorkers } from "@/server/services/workers";
import { requireUser } from "@/server/session";
import { isDue } from "@/next-steps";
import { telegram } from "@/server/telegram/api";
import { chatFor } from "@/server/telegram/notify";
import { statusGroup, type StatusGroup } from "@/status";

type Row = Awaited<ReturnType<typeof listTargets>>[number];

const groups: { key: StatusGroup; title: string }[] = [
  { key: "you", title: "Your move" },
  { key: "working", title: "Being worked on" },
  { key: "sent", title: "Waiting to hear back" },
];

export default async function CompaniesPage() {
  const user = await requireUser();
  const db = await getDb();
  const [targets, waiting, workers, chat, profile] = await Promise.all([
    listTargets(db, user.id),
    countWaitingJobs(db, user.id),
    listWorkers(db, user.id),
    chatFor(db, user.id),
    getProfile(db, user.id),
  ]);
  // An application that is out comes back to the top on the day something is due.
  const groupOf = (t: Row): StatusGroup => (statusGroup[t.status] === "sent" && t.steps.some((s) => isDue(s)) ? "you" : statusGroup[t.status]);
  const inGroup = (key: StatusGroup) => targets.filter((t) => groupOf(t) === key);
  const ended = inGroup("ended");
  const isWorking = targets.some((t) => t.isWorking) || workers.some((w) => w.isNew);
  const missing = missingEssentials(profile);

  return (
    <>
      <AutoRefresh seconds={isWorking ? 6 : 30} />
      <h1 className="sr-only">Companies</h1>
      <AddCompany />
      <LaptopNotice workers={workers} waiting={waiting} />

      {(missing.length > 0 || (telegram() && !chat)) && (
        <ul className="text-muted mt-4 space-y-1 text-sm">
          {telegram() && !chat && (
            <li>
              <Link className="link text-ink" href="/settings">
                Connect Telegram
              </Link>{" "}
              to add companies and answer questions from your phone.
            </li>
          )}
          {missing.length > 0 && (
            <li>
              Your{" "}
              <Link className="link text-ink" href="/profile">
                profile
              </Link>{" "}
              is missing {listOf(missing)}.
            </li>
          )}
        </ul>
      )}

      {targets.length === 0 ? (
        <div className="panel mt-8 p-5">
          <h2>Start with one company you really want</h2>
          <p className="text-muted mt-1">
            You&apos;ll get a proper read on what they do, the role that fits you best, a resume and answers written for it, and messages to the people worth reaching.
          </p>
        </div>
      ) : (
        <div className="mt-8 space-y-8">
          {groups.map(({ key, title }) => {
            const rows = inGroup(key);
            return rows.length > 0 && <Group key={key} title={title} rows={rows} />;
          })}
          {ended.length > 0 && (
            <details>
              <summary className="text-muted w-fit text-sm font-medium">{plural(ended.length, "ended company", "ended companies")}</summary>
              <div className="mt-3">
                <Rows rows={ended} />
              </div>
            </details>
          )}
        </div>
      )}
    </>
  );
}

function Group({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section>
      <h2 className="mb-2.5">
        {title} <span className="text-muted font-normal tabular-nums">{rows.length}</span>
      </h2>
      <Rows rows={rows} />
    </section>
  );
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <ul className="panel divide-rule divide-y overflow-hidden">
      {rows.map((t) => (
        <li key={t.id}>
          <Link href={`/companies/${t.id}`} className="hover:bg-sunken/50 block px-4 py-3 -outline-offset-2">
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate">
                <span className="font-semibold">{t.companyName}</span>
                {t.roleHint && <span className="text-muted"> {t.roleHint}</span>}
              </span>
              <Status status={t.status} />
            </span>
            <Detail row={t} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The one line that matters most right now: what is happening, else what to do, else what happened last. */
function Detail({ row: t }: { row: Row }) {
  const [step, ...more] = t.steps.filter((s) => isDue(s));
  const next = t.steps[0];
  const line = "text-muted mt-0.5 flex justify-between gap-3 text-sm";
  if (t.activity) return <span className={`${line} truncate`}>{t.activity}</span>;
  if (step) {
    return (
      <span className={line}>
        <span className="text-ink min-w-0 truncate">{step.text}</span>
        {more.length > 0 && <span className="shrink-0">{more.length} more</span>}
      </span>
    );
  }
  if (next?.due) {
    return (
      <span className={line}>
        <span className="min-w-0 truncate">{next.text}</span>
        <span className="shrink-0">{day(next.due)}</span>
      </span>
    );
  }
  if (!t.lastEvent) return null;
  return (
    <span className={line}>
      <span className="min-w-0 truncate">{t.lastEvent.message}</span>
      <span className="shrink-0 tabular-nums">{ago(t.lastEvent.createdAt)}</span>
    </span>
  );
}

function LaptopNotice({ workers, waiting }: { workers: Awaited<ReturnType<typeof listWorkers>>; waiting: number }) {
  if (workers.some((w) => w.state === "online" || w.isNew)) return null;
  const queue = waiting ? ` ${plural(waiting, "company is", "companies are")} waiting.` : "";
  const stuck = workers.find((w) => w.state === "claude_not_ready");
  const link = (text: string) => (
    <Link className="link" href="/settings">
      {text}
    </Link>
  );
  return (
    <p className="bg-move-fill text-move mt-4 rounded-lg px-4 py-3 text-sm">
      {!workers.length ? (
        <>
          The worker that does the research isn&apos;t running yet.{queue} {link("Start it")}
        </>
      ) : stuck ? (
        <>
          {stuck.name} is on, but can&apos;t start: {stuck.claudeDetail}
          {queue}
        </>
      ) : (
        <>
          The worker on your laptop isn&apos;t running.{queue || " Anything you add will wait for it."} {link("Start it")}
        </>
      )}
    </p>
  );
}

const listOf = (items: string[]) => new Intl.ListFormat("en-GB").format(items);
