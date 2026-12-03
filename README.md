# Preset Store — preset.taggerth.com

Premium store for Lightroom presets and DaVinci Resolve colour-grading assets, for a two-partner business
serving Myanmar (MMK pricing, English + Burmese). Manual KBZPay payments approved via Telegram; automatic
email delivery of expiring download links.

> **Status:** Phase 4 (real checkout: slip upload to R2, Turnstile, rate limits — all local). See `PROJECT_STATUS.md`.

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind CSS |
| Hosting + API | One Cloudflare Worker with Static Assets, Hono router |
| Database | Cloudflare D1 (SQLite) with SQL migrations |
| File storage | Cloudflare R2 (public media, private products, private slips) |
| Admin login | Cloudflare Access (Google sign-in) + in-app allowlist |
| Bot protection | Cloudflare Turnstile |
| Notifications | Telegram Bot API (direct) |
| Email | Google Apps Script + MailApp (hello@taggerth.com), pull-based outbox |
| Tests | Vitest, @cloudflare/vitest-pool-workers |

Details: `docs/ARCHITECTURE.md`.

## Project structure (planned)

```
preset-store/
├─ CLAUDE.md               permanent instructions for Claude sessions
├─ PROJECT_STATUS.md       what's done / next
├─ DEPLOYMENT.md           Cloudflare, DNS, Telegram, Apps Script, backups
├─ SECURITY.md             security design & limitations
├─ docs/                   ARCHITECTURE.md, ROADMAP.md, legal page drafts
├─ src/
│  ├─ client/              React app (pages, components, i18n/en.json, i18n/my.json)
│  ├─ worker/              Worker entry, routes (public, admin, telegram, mail, download), services, cron
│  └─ shared/              types & validation schemas used by both sides
├─ migrations/             D1 SQL migrations 0001_*.sql …
├─ apps-script/            Code.gs + email templates for Google Apps Script
├─ public/                 static files (favicon, fonts, placeholder images)
├─ scripts/                helper scripts (seed sample data, backups)
├─ tests/                  unit & integration tests
├─ wrangler.jsonc          Worker config (bindings: DB, R2 buckets, vars)  ← Phase 3
├─ .dev.vars               local secrets (git-ignored, never committed)
├─ .env.example            placeholder list of required secrets
└─ package.json            ← Phase 2
```

## Prerequisites (Windows)

- **Node.js LTS** — https://nodejs.org (choose the LTS installer)
- **Git for Windows** — https://git-scm.com/download/win
- Optional: **Visual Studio Code** — https://code.visualstudio.com
- Wrangler (Cloudflare CLI) is installed per project by `npm install`; no global install needed.

## Local development

```powershell
npm install          # install dependencies (after every pull that changes package.json)
npm run db:reset     # create the LOCAL database: migrations + sample products (safe to repeat)
npm run dev          # site + API at http://localhost:5173  (add "-- --host" to open it on your phone)
npm test             # run all tests (uses its own temporary database)
npm run build        # type-check + production build
```

Windows PowerShell: type `npm.cmd` instead of `npm`. Stop `npm run dev` (Ctrl+C) before `db:reset`.

Set KBZPay details shown at checkout (local):
`npm run kbzpay -- --name "Account Name" --phone "09 123 456 789" --qr C:\path\to\qr.png`

Useful extras: `npm run db:migrate` (apply new migrations to the local DB), `npm run cf-types`
(regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc`).

## Environment variables

Local secrets go in `.dev.vars` (copy from `.env.example`). Production secrets are set with
`npx wrangler secret put NAME`. Never commit real values. List of variables: `.env.example`.

## Database

- Schema changes only through new files in `migrations/` (`0003_*.sql` …) — never edit an applied migration.
- `migrations/0002_defaults.sql` holds real starting data (partners, default revenue rule, settings).
- `scripts/seed-sample.sql` holds SAMPLE products (`is_sample = 1`) for local development only.
- Production (`--remote`) migrations are applied in Phase 8, with owner approval.

## Deployment

See `DEPLOYMENT.md`. Never deploy to production or change DNS without the owner's approval.
