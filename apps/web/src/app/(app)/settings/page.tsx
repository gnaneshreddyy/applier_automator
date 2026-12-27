import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connectTelegram, connectThisComputer, disconnectTelegram, forgetLaptop, newInviteLink, newLaptopCommand } from "@/app/actions";
import { AutoRefresh, ConfirmSubmit, OneTimeValue, Submit } from "@/components/form";
import { ago } from "@/format";
import { getDb } from "@/server/db/client";
import { listWorkers, type WorkerState } from "@/server/services/workers";
import { requireUser } from "@/server/session";
import { telegram } from "@/server/telegram/api";
import { chatFor } from "@/server/telegram/notify";
import { whoseComputer } from "@/server/this-computer";
import { workerCommand } from "@/server/worker-command";
import { SignOut } from "./sign-out";

export const metadata: Metadata = { title: "Settings" };

const STATE: Record<WorkerState, string> = { online: "Online", claude_not_ready: "Needs attention", offline: "Offline" };

export default async function SettingsPage() {
  const user = await requireUser();
  const db = await getDb();
  const [workers, chat, computer] = await Promise.all([listWorkers(db, user.id), chatFor(db, user.id), whoseComputer(db, user.id)]);
  const hasBot = Boolean(telegram());

  return (
    <>
      <AutoRefresh seconds={10} />
      <h1>Settings</h1>
      <div className="mt-6 space-y-6">
        <Card title="The worker on your laptop" intro="A small program that does the research and writing, through your own Claude login. While it's off, companies wait in the queue.">
          {workers.length > 0 && (
            <ul className="divide-rule mb-5 divide-y">
              {workers.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0">
                  <div className="min-w-0">
                    <p className="font-medium">{w.name}</p>
                    <p className={`text-sm ${w.state === "claude_not_ready" ? "text-move" : "text-muted"}`}>
                      {STATE[w.state]}
                      {w.state === "claude_not_ready" && w.claudeDetail && `. ${w.claudeDetail}`}
                      {w.state === "offline" && (w.lastSeenAt ? `, last seen ${ago(w.lastSeenAt)}` : "")}
                    </p>
                    {w.state === "offline" && (
                      <p className="text-muted mt-1 text-sm">
                        {computer === "remote" ? (
                          <>
                            To start it, run <code className="text-ink break-all select-all">{workerCommand("start")}</code>
                          </>
                        ) : (
                          "It runs together with this website. Close the Applier window and open Start Applier again."
                        )}
                      </p>
                    )}
                  </div>
                  <form action={forgetLaptop.bind(null, w.id)}>
                    <ConfirmSubmit confirm="Disconnect it">Disconnect</ConfirmSubmit>
                  </form>
                </li>
              ))}
            </ul>
          )}
          {computer === "remote" && (
            <OneTimeValue
              create={newLaptopCommand}
              action={workers.length ? "Connect another laptop" : "Get the command to start it"}
              note="Run this in the applier folder on your laptop within 15 minutes, and leave that window open."
            />
          )}
          {computer === "unused" && (
            <form action={connectThisComputer}>
              <Submit pendingText="Connecting">Use this computer</Submit>
            </form>
          )}
          {computer === "someone_else" && (
            <form action={connectThisComputer}>
              <p className="text-muted mb-3 max-w-prose text-sm">
                This computer is doing the research for another account. It can work for one person at a time, through whichever Claude login is on it.
              </p>
              <ConfirmSubmit confirm="Switch it to me" cancel="Leave it">
                Use it for my companies
              </ConfirmSubmit>
            </form>
          )}
        </Card>

        <Card title="Telegram" intro="Text a company name to the bot, and answer questions there.">
          {chat ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>Connected{chat.username ? ` as @${chat.username}` : ""}.</p>
              <form action={disconnectTelegram}>
                <ConfirmSubmit confirm="Disconnect it">Disconnect</ConfirmSubmit>
              </form>
            </div>
          ) : hasBot ? (
            <form action={connectTelegram}>
              <Submit className="btn-quiet" pendingText="Opening Telegram">
                Connect Telegram
              </Submit>
              <p className="text-muted mt-2 text-sm">Telegram opens with the bot. Tap Start there.</p>
            </form>
          ) : (
            <p className="text-muted">No bot is set up for this site yet. The setup guide shows how to make one with @BotFather.</p>
          )}
        </Card>

        <Card title="Invite someone" intro="They get their own account, profile, laptop and Telegram. Neither of you can see the other's data.">
          <OneTimeValue create={newInviteLink} action="Create an invite link" note="Works once, for 7 days." />
        </Card>

        <Card title="Account" intro={`Signed in as ${user.email}.`}>
          <SignOut />
        </Card>
      </div>
    </>
  );
}

function Card({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <section className="panel p-4 sm:p-6">
      <h2 className="text-lg">{title}</h2>
      <p className="text-muted mt-0.5 mb-4 max-w-prose">{intro}</p>
      {children}
    </section>
  );
}
