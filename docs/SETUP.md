# Setup

## On one computer

1. Install [Node.js](https://nodejs.org) 22.18 or newer.
2. Install Claude Code:

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

3. Open a new terminal, run this, and sign in with your own Claude account:

   ```powershell
   claude
   ```

4. Open **Start Applier.cmd** in this folder, or run `pnpm start`. The first time takes a few minutes. The website
   opens by itself; leave the other window open.
5. The first account needs the `SETUP_CODE` from `apps/web/.env.local`.

One account is one person: their resume, LinkedIn, X, Gmail and Telegram. For a second person, use **Settings >
Invite someone**. This computer works for one account at a time, which Settings can switch.

For Telegram, get a token from [@BotFather](https://t.me/BotFather), put it after `TELEGRAM_BOT_TOKEN=` in
`apps/web/.env.local`, and start Applier again. The bot then works from your phone. The website itself opens only on
this computer until you put it online.

## Online

Three parts: the website, the Telegram bot, and the laptop. Only one person does parts 1 and 2. Everyone who
uses the site does part 3 on their own laptop.

### 1. The website

You need free accounts on GitHub, [Supabase](https://supabase.com) and [Vercel](https://vercel.com).

1. Push this repository to your GitHub. A private one is fine.
2. In Supabase, create a project. Open **Connect** and copy the **Transaction pooler** address. Put your
   database password into it.
3. In Vercel, import the repository and set **Root Directory** to `apps/web`.
4. Add these environment variables:

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | The Supabase address from step 2 |
   | `APP_URL` | Your site's address, such as `https://your-app.vercel.app`, with no slash at the end |
   | `AUTH_SECRET` | A new random value |
   | `TELEGRAM_WEBHOOK_SECRET` | Another new random value |
   | `SETUP_CODE` | At least 12 characters. You type it once, to create the first account |
   | `TELEGRAM_BOT_TOKEN` | From part 2 |
   | `ENABLE_EXPERIMENTAL_COREPACK` | `1`, so Vercel uses the pnpm version this project asks for |

   For each random value, run:

   ```powershell
   node -p "crypto.randomBytes(32).toString('base64url')"
   ```

5. Under **Settings > Functions**, pick the region closest to your Supabase project.
6. Deploy. The database tables are created during the build.
7. Open `https://your-app.vercel.app/join`, enter the setup code, and create your account. The code stops
   working after that.
8. To add someone, use **Settings > Invite someone** and send them the link.

On a phone, use the browser's **Add to Home Screen** to open the site like an app.

### 2. The Telegram bot

1. In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot`, and follow it.
2. Put the token it gives you into Vercel as `TELEGRAM_BOT_TOKEN`, then redeploy.
3. Put the same `APP_URL`, `AUTH_SECRET`, `SETUP_CODE`, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` into a
   local `apps/web/.env.local`, and run this once:

   ```powershell
   pnpm telegram:setup
   ```

4. On the website, open **Settings**, tap **Connect Telegram**, then **Start**.

Each person connects their own chat to the same bot.

### 3. The laptop

1. Install [Node.js](https://nodejs.org) 22.18 or newer, then pnpm:

   ```powershell
   npm install -g pnpm
   ```

2. Install Claude Code:

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

3. Open a new terminal, run this, and sign in with your own Claude account:

   ```powershell
   claude
   ```

4. Get this project and install it:

   ```powershell
   git clone <your repository> applier
   ```

   ```powershell
   cd applier; pnpm install
   ```

5. On the website, open **Settings**, tap **Get the command to start it**, and run what it shows in the project
   folder. It connects this laptop and starts working, so leave the window open.

After that, `pnpm worker start` in the project folder starts it again.

If something is off, `pnpm worker doctor` says what. The laptop has to be awake to work, so turn off sleep while
plugged in if you want it running through the day.

#### Choosing models

`.applier/worker.json` in your home folder accepts optional settings: `"writingModel"` for the resume and
messages (your plan's default if left out), and `"researchModel"` and `"lookupModel"` for researching a company and
finding its careers page (`"sonnet"` if left out).

## If someone forgets their password

The site sends no email, so whoever runs it resets the password. This prints a new one and signs them out
everywhere:

```powershell
$env:DATABASE_URL = "<the Supabase address>"; pnpm reset-password them@example.com
```

On one computer, close Applier first and leave the `DATABASE_URL` part out.
