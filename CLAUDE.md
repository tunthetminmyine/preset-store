# CLAUDE.md — Permanent Instructions for Claude Sessions

Read this file first in every new session, then read `PROJECT_STATUS.md` to see where we are.

## 1. Project in one paragraph

A premium e-commerce store at **preset.taggerth.com** selling digital colour assets for a two-partner business:
**Partner A (friend)** owns Lightroom presets (XMP/DNG, bundles); **Partner B (owner of this repo)** owns DaVinci Resolve
assets (LUTs/.cube, PowerGrades, film emulation, cinematic packs). One shared storefront, but ownership, sales,
revenue and settlements are tracked **per partner**. Primary market: **Myanmar**. Prices in **MMK**. UI in **English and
Burmese (Unicode only)**. Payment: **manual KBZPay transfer + slip upload**, approved by a partner pressing
**Approve** in a private Telegram group. Delivery: automatic email from **hello@taggerth.com** with expiring download links.

## 2. Working rules (from the owner)

- Work phase by phase (see `docs/ROADMAP.md`). Never jump ahead to production. Stop for review after each phase.
- The owner is a creative professional, not a web developer: explain things in plain language, give exact click-paths
  and commands, and give **one manageable set of instructions at a time**.
- Do technical work directly whenever tools allow. Ask the owner only for things that need their accounts or hands.
- Do not re-ask questions already answered — check `PROJECT_STATUS.md` → "Answered questions" first.
- **Never** buy subscriptions, add payment methods, enable billable products, or change production DNS without explicit approval.
- Verify current docs / free-tier limits before relying on them (they change). Record what you verified and when.
- After every phase: run tests, update `PROJECT_STATUS.md` (and other docs if affected), summarise for the owner.
- Never claim the site is "completely secure" because tests pass.

## 3. Priorities (in order)

**Lowest cost → Security → Reliability → Automation → Premium design → Scalability.**
Target extra infrastructure cost: **0 THB/month**.

## 4. Architecture decisions (summary — full detail in `docs/ARCHITECTURE.md`)

| # | Decision | Why |
|---|---|---|
| AD-1 | **One Cloudflare Worker with Static Assets** (not Cloudflare Pages) serves the React SPA *and* the `/api/*` backend | Cloudflare recommends Workers Static Assets for new projects; one deploy, one config; static asset requests are free and unlimited |
| AD-2 | Frontend: React + Vite + TypeScript + Tailwind CSS, built with `@cloudflare/vite-plugin` | As per brief; Vite plugin runs the Worker locally during dev |
| AD-3 | Backend router: **Hono**; validation: **Zod**; SQL: hand-written **prepared statements** (no ORM) | Small, fast within 10 ms CPU free limit, easy to audit |
| AD-4 | Database: **Cloudflare D1**, schema changes only via `migrations/NNNN_*.sql` | Free tier ample; SQL is auditable |
| AD-5 | Storage: **Cloudflare R2**, three buckets: `preset-media` (public previews), `preset-products` (private), `preset-slips` (private, auto-delete lifecycle) | Separates public, paid and sensitive data |
| AD-6 | Admin auth: **Cloudflare Access (Zero Trust free plan) with Google login** in front of `/admin*` and `/api/admin*`, **plus** the Worker verifies the Access JWT and checks an `admin_users` allowlist/role in D1 | Free, no passwords to store, defence in depth |
| AD-7 | Telegram Bot API called **directly** from the Worker; webhook secured with `secret_token`, chat-ID check and user-ID allowlist | No n8n needed |
| AD-8 | Email: **Google Apps Script + MailApp in PULL mode** — Apps Script runs every minute, fetches pending jobs from the Worker outbox (HMAC-signed), sends, acknowledges | No public Apps Script web app, no shared "Anyone" deployment, simple retry, persistent outbox in D1 |
| AD-9 | Downloads: email links open a **landing page**; the actual file streams only after the customer clicks a button (defeats email link scanners). Tokens are 256-bit random, stored **hashed**; files stream from R2 through the Worker | No storage credentials or permanent links ever exposed |
| AD-10 | Money stored as **integer MMK**; all prices computed server-side; order items snapshot price, discount allocation, owner and revenue-share rule at purchase time | Historical accuracy for partner settlements |
| AD-11 | Daily **Cron Trigger** for housekeeping (expire tokens, retry stuck outbox items, alert stale pending orders) | Free on Workers Free plan |
| AD-12 | DNS: `preset.taggerth.com` needs `taggerth.com` to use Cloudflare nameservers (Workers custom domains require a Cloudflare zone). This is a **Phase 8 decision requiring owner approval**; all Google Workspace records must be copied exactly | See `DEPLOYMENT.md` §DNS |

Change an architecture decision only after explaining pros/cons to the owner; log it in `docs/ARCHITECTURE.md` → Decision log.

## 5. Budget guardrails

- Stay on **Workers Free**. Workers/D1/Turnstile/Access/Telegram/Apps Script cannot bill us on free plans — they stop working at limits instead.
- **R2 is the only component that can produce a bill** (it requires a payment method on file; overage is billed).
  Keep total R2 storage **< 8 GB** (app-level check), slip lifecycle deletion on, no Infrequent Access storage class.
- Free-tier limits that matter (verified 2026-12-02, re-check before launch):
  Workers 100k requests/day & 10 ms CPU/request; D1 5M rows read/day, 100k rows written/day, 5 GB total (500 MB per DB);
  R2 10 GB-month, 1M Class A, 10M Class B per month, free egress; Apps Script MailApp 1,500 recipients/day (Workspace).
- Never do heavy CPU work in the Worker (no image resizing, no zipping). Upload pre-made ZIPs and pre-sized images.

## 6. Coding conventions

- TypeScript `strict: true` everywhere. No `any` without a comment explaining why.
- Folder layout: see README §Project structure. Shared types in `src/shared/`.
- API responses: `{ ok: true, data }` or `{ ok: false, error: { code, message } }`. Never leak stack traces or SQL to clients.
- All SQL via `env.DB.prepare(...).bind(...)`. **Never** string-concatenate user input into SQL.
- Multi-step writes use `env.DB.batch([...])` (atomic). State transitions use conditional updates
  (`UPDATE ... WHERE id=? AND status='pending_verification'`) and check `meta.changes === 1`.
- IDs: public order number `PS-000128` style for humans + random internal ID (ULID) for URLs.
- i18n: all user-facing strings in `src/client/i18n/{en,my}.json`. Burmese = Unicode (no Zawgyi). Font: self-hosted Noto Sans Myanmar.
- Dates stored as ISO-8601 UTC text; displayed in Asia/Yangon (UTC+06:30).
- Tests: Vitest 5 in Node. Worker/API tests get a real in-memory D1 from `wrangler`'s `getPlatformProxy`
  (`tests/helpers/env.ts`, applies all migrations). `@cloudflare/vitest-pool-workers` was not used: it needs Vitest 4,
  which triggers an npm install bug (2026-12-03). Every bug fix gets a test.
- Commits: small, descriptive, imperative mood. Never commit secrets, `.dev.vars`, `.env`, real customer data or slips.

## 7. Security rules (non-negotiable — detail in `SECURITY.md`)

- Secrets only in `wrangler secret put` (prod) / `.dev.vars` (local, git-ignored). `.env.example` holds placeholders only.
- Never trust browser prices, totals, owner IDs or statuses.
- Payment slips and paid files are never publicly reachable. Slip images validated by magic bytes, ≤ 5 MB, JPG/PNG/WebP.
- Payments are approved **only by a human** who checked the real KBZPay history. No OCR/AI auto-approval.
- Telegram actions: verify `X-Telegram-Bot-Api-Secret-Token`, chat ID, and that `from.id` is one of the two allowlisted admins.
- Every important action writes an `audit_logs` row.
- Sample/test data is flagged `is_sample = 1` and excluded from real financial reports.

## 8. How to start a new session

1. Read `CLAUDE.md` (this), `PROJECT_STATUS.md`, then the doc for the current phase.
2. Confirm with the owner what they want to do this session if unclear; otherwise continue with "Next recommended actions".
3. Before finishing: update `PROJECT_STATUS.md` (completed / pending / known issues / test results / next actions).
