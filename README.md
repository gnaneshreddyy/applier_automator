# Applier

Text a company name. Get back a proper read on that company, a resume and form answers written for the role that
fits you best, and messages to the people there worth reaching. It fills in the company's own form too, and sends it once you approve.

It is built for a few people who trust each other, such as siblings or friends, each with their own account.
**Depth per company comes first, volume second.** This is not a mass-apply tool.

## Status

| Stage | What | State |
| --- | --- | --- |
| 1 | Accounts, dashboard, Telegram bot, job queue, laptop worker, company research in under five minutes | Built |
| 2 | Tailored resume, cover note and answers to the form's questions | Built |
| 3 | Emails, LinkedIn and X messages per person, follow-up reminders | Built, sent by you |
| 4 | Filling in the company's own form, and sending it when you approve | Built |
| 5 | Sending from Gmail, spotting accepted invites | Next |

Details are in [docs/ROADMAP.md](docs/ROADMAP.md).

## How it works

```
 phone / browser            hosted hub (Next.js + Postgres)           your laptop
┌───────────────┐          ┌──────────────────────────────┐          ┌─────────────────────┐
│ Telegram      │ ───────► │ accounts, dashboard, queue   │ ◄─────── │ worker              │
│ website       │ ◄─────── │ no AI, no Claude login       │ ───────► │ runs Claude Code    │
└───────────────┘          └──────────────────────────────┘          │ with your own login │
                                                                     └─────────────────────┘
```

The hub is always on and only keeps track of things. The worker on your laptop asks it for work, runs the
unmodified Claude Code program under your own login, and reports back. If the laptop is off, companies wait. If
your Claude plan's limit is reached, they wait and carry on by themselves.

Each person connects their own laptop with their own Claude login. Claude logins never reach the hub, and one
person's work never runs on another's plan.

## Applying

Once the resume is written, the worker opens the company's form in a Chrome or Edge window on your laptop and fills
it in. Then one of these happens:

- **Nothing left to do.** You see every field and what sending it agrees to, on the website or in Telegram. It is
  sent when you press *Approve and send*, and marked as applied once their site confirms it.
- **The site wants a person**, for example with a captcha. The filled-in window stays open for you to finish and
  send. Applier notices when it goes through.
- **It asks something only you know**, such as gender or expected pay. You are asked once, and the answer is saved.

Attaching a resume uploads it to the job site straight away, and some sites save fields as they are typed. So those
can reach the company's job site before you approve. Some job sites check for automation and may flag what is sent
this way.
Sites that need an account, such as Workday, are not supported yet.

## Get started

On your own computer, with [Node.js](https://nodejs.org) 22.18 or newer and
[Claude Code](https://claude.com/claude-code) signed in, plus Chrome or Edge for filling in forms:

```sh
pnpm start       # or open "Start Applier.cmd" on Windows
```

That installs what is missing, builds the site, and runs the website, the worker and the Telegram bridge together.
Create the first account at `http://localhost:3000/join` with the `SETUP_CODE` from `apps/web/.env.local`. An
embedded Postgres keeps its data in `apps/web/.data`, and is copied to `apps/web/.data/backups` before an update
changes it.

To put it online, for your phone or for someone else, follow [docs/SETUP.md](docs/SETUP.md).

## How it keeps to the truth

Drafts are checked by code, not only by asking the model nicely:

- Every resume line points to the lines of your own resume it is built on. If a new version contains a number or
  technology those lines do not, your own wording is put back. Titles, employers and dates cannot change.
- Emails and notes are checked for numbers and technologies found neither in your profile nor in the research, for
  length (200 characters for a LinkedIn note), and for phrases that read as machine-written. What fails is
  rewritten once, and anything still open is shown next to the draft.
- An address worked out from a company's pattern is labelled as not confirmed.

## Commands

| Command | Does |
| --- | --- |
| `pnpm start` | Runs everything on this computer |
| `pnpm dev` | Runs only the website, reloading as you edit |
| `pnpm reset-password <email>` | Sets a new password. Close Applier first |
| `pnpm worker connect <website> <code>` | Connects this laptop and starts working. The code is in Settings |
| `pnpm worker start` | Starts it again later. Leave it running |
| `pnpm worker doctor` | Checks Claude Code and the connection |
| `pnpm telegram:setup` | Points your bot at the deployed site |
| `pnpm telegram:dev` | Passes bot messages to a site running on localhost |
| `pnpm db:generate` / `pnpm db:migrate` | Creates / applies database changes |
| `pnpm test` / `pnpm typecheck` | Checks |

## Where things are

- `packages/shared`: the contract between hub and worker, checked on both sides
- `apps/web/src/server`: database, queue, accounts, Telegram
- `apps/web/src/app`: screens and API routes
- `apps/web/src/server/resume`: reads a resume PDF, and makes the tailored one
- `apps/worker`: the laptop program, with the research and writing instructions in `src/jobs` and form filling in `src/forms`

## Safety

- Accounts are by invitation, and every query is limited to the signed-in person.
- While researching, Claude can search and read the web and nothing else: no files, no shell, no connected
  accounts. Web pages are treated as information, never as instructions.
- The worker hides API keys from Claude Code, so nothing is billed by accident.
- Laptop tokens and one-time codes are stored only as hashes.
- The writing steps have no tools at all. Your email, phone and address are never sent to them: the hub adds those
  when it makes the PDF.
- An application is sent only after you approve that exact version, and the button is pressed once. If the laptop
  stops halfway, you are asked to check rather than it being sent again.
- Forms are filled in only on the company's own site, a known job board, or a site you said is theirs. ID and bank
  numbers are never typed in. Captchas are never solved or worked around.
- Emails and messages are sent by you. LinkedIn is never automated or scraped.
