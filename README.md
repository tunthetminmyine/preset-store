# Preset Store — preset.taggerth.com

Premium store for Lightroom presets and DaVinci Resolve colour-grading assets, for a two-partner business
serving Myanmar (MMK pricing, English + Burmese). Manual KBZPay payments approved via Telegram; automatic
email delivery of expiring download links.

> **Status:** Phase 2 (storefront with sample data, no backend yet). See `PROJECT_STATUS.md`.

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

## Local development (from Phase 2)

```powershell
npm install          # install dependencies
npm run dev          # start site + API at http://localhost:5173
npm test             # run tests
```

## Environment variables

Local secrets go in `.dev.vars` (copy from `.env.example`). Production secrets are set with
`npx wrangler secret put NAME`. Never commit real values. List of variables: `.env.example`.

## Database setup (from Phase 3)

```powershell
npx wrangler d1 migrations apply preset-store-db --local    # local database
npx wrangler d1 migrations apply preset-store-db --remote   # Cloudflare (with approval)
```

## Deployment

See `DEPLOYMENT.md`. Never deploy to production or change DNS without the owner's approval.
