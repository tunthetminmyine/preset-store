# Project Status

_Last updated: 2026-12-03 (Phase 3 session 1)_

## Current phase

**Phase 3 — Backend & database** (built and tested locally; waiting for owner review)

Architecture AD-1…AD-12 approved by the owner on 2026-12-03 ("start Phase 3" after being asked to confirm).

## Completed

### Phase 1
- [x] Brief reviewed, free-tier limits verified, architecture + roadmap + docs written
- [x] Node.js and Git on Windows; private repo https://github.com/tunthetminmyine/preset-store
- [x] Local clone at `C:\Users\ERIC\Projects\preset-store`, connected to Claude

### Phase 2 (2026-12-02) — pushed to GitHub as commit 31b8d7d
- [x] Vite + React 19 + TS strict + Tailwind 4 storefront: home, shop, product (before/after slider), cart,
      checkout UI, order status (preview), info/legal pages, 404, EN/MY switch, mobile layout
- [x] Burmese rendering checked with Noto Sans Myanmar (line-height/letter-spacing fixes)

### Phase 3 (2026-12-03)
- [x] One Cloudflare Worker (`wrangler.jsonc`, `src/worker/index.ts`) + `@cloudflare/vite-plugin`: `npm run dev` runs site + API + local D1
- [x] D1 schema `migrations/0001_init.sql`: partners, admin_users, products (+translations, media, files, bundle_items),
      coupons, counters, orders, order_items (price/owner/rule snapshots), payments (txn_ref UNIQUE, case-insensitive),
      download_tokens/events, email_outbox, telegram_outbox, revenue_share_rules, revenue_records, expenses, settings,
      audit_logs, rate_limits. CHECK constraints for money and statuses.
- [x] `migrations/0002_defaults.sql`: 2 partners, default revenue rule (owner 100%), settings keys
- [x] `scripts/seed-sample.sql`: the 8 sample products (is_sample = 1) — local only; `npm run db:reset`
- [x] API (Hono + Zod): `GET /api/health`, `GET /api/products`, `GET /api/products/:slug`, `POST /api/cart/quote`
      (server-side prices), `GET /api/orders/:id` (public status, masked email)
- [x] Services: `createOrder` (one atomic DB.batch: order, items, payment, outbox rows, audit; txn ref reuse refused,
      including simultaneous submits), revenue split + discount allocation + revenue records (idempotent)
- [x] Storefront now loads products from the API (loading/error states); checkout "amount to pay" comes from the server
- [x] Removed `src/client/data/sampleProducts.ts` (data now lives in the database seed) — owner deletes it via `git rm`

## Pending

- [ ] Owner: `npm install`, `npm run db:reset`, `npm run dev` on Windows and look around (should look the same as Phase 2)
- [ ] Owner: commit + push Phase 3 (incl. `git rm src/client/data/sampleProducts.ts`)
- [ ] Owner: brand inputs (store name, logo) — still "Preset Store"
- [ ] Partners: real products/prices/texts; Burmese wording review; legal drafts review
- Not needed yet: Cloudflare account (local dev needs none). Needed in Phase 4 (R2) — owner creates a free account then.

## Verified facts (2026-12-02 — re-check before launch)

| Service | Free allowance | What happens past it |
|---|---|---|
| Workers Free | 100,000 requests/day, 10 ms CPU/request; static asset requests free & unlimited | Requests fail (Error 1027) — no bill |
| D1 Free | 5M rows read/day, 100k rows written/day, 5 GB total, 500 MB per DB, 10 DBs, 7-day Time Travel | Queries fail until daily reset — no bill |
| R2 | 10 GB-month, 1M Class A, 10M Class B ops/month, free egress; **needs R2 subscription checkout (payment method)** | **Billed**: $0.015/GB-month, $4.50/M Class A, $0.36/M Class B |
| Cloudflare Access (Zero Trust Free) | up to 50 users | — |
| Cloudflare Email Service sending | only on Workers Paid | not used |
| Apps Script (Workspace account) | MailApp ≈ 1,500 recipients/day, URL Fetch 100k/day, triggers 6 h/day | Sending stops until reset |
| Telegram Bot API, Turnstile | free | — |

## Important decisions

See `CLAUDE.md` §4 and `docs/ARCHITECTURE.md` → Decision log (AD-1 … AD-15).

## Open questions for the owner (ask when the relevant phase starts)

1. KBZPay: personal or business/merchant account? Does it allow commercial collection? (**before Phase 4**)
2. Is `hello@taggerth.com` a full Workspace user or an alias/group? Apps Script must run as a real user. (Phase 6)
3. Are you the Google Workspace super-admin? (Phase 6/7)
4. Partner's Google email (for admin login) and Telegram account (Phase 5/7)
5. Brand assets: logo, store name (owner is making them)
6. Default revenue-share rule (assumed: 100% to product owner; shared expenses 50/50) (Phase 7)
7. Payment-slip retention period (proposed: 180 days after order completion) (Phase 4)

## Answered questions

- Domain: preset.taggerth.com; business email hello@taggerth.com (Google Workspace)
- Partner product ownership: Lightroom → friend; DaVinci Resolve → owner
- No n8n unless necessary; guest checkout only; MMK; English + Burmese
- Owner's computer: Windows (x64); project at `C:\Users\ERIC\Projects\preset-store`; uses PowerShell/cmd in Windows Terminal
- Owner prefers replies in Burmese (mixed with English terms); Claude checks the owner's Terminal via screenshots instead of asking for them
- Architecture approved 2026-12-03

## Known issues / limitations

- Claude works in a cloud copy (`/home/claude/work/preset-store`, npm allowed) and writes changed files into the owner's
  folder. Claude cannot push to GitHub or type in the owner's terminal; the owner runs git commands.
- `@cloudflare/vitest-pool-workers` not used (needs Vitest 4 → npm "edgesOut" install bug). Tests use wrangler's
  `getPlatformProxy` instead — same D1 engine, runs in Node.
- `package.json` overrides `ws` to ^8.22.3 (fixes a high-severity advisory in Miniflare's dependency; dev-only tool).
- Order status page and order submission are still preview-only (browser storage) until Phase 4.
- KBZPay name/number on checkout still come from `src/client/config.ts` placeholders (settings API in Phase 4).
- Burmese wording written by Claude — needs native review.

## Testing results (2026-12-03)

- `npm run typecheck` (client + worker configs, strict): clean
- `npm test`: 44/44 passed — pricing 8, validation 7, revenue maths 9, API/DB 20 (catalogue, server pricing incl. ignoring
  browser prices and SQL-injection-style IDs, atomic order creation, price snapshots, sequential order numbers,
  txn-ref reuse incl. different letter case and two simultaneous submits, public status masking, revenue records
  idempotent + historical rule kept, DB CHECK constraints)
- `npm run build`: OK (client JS 88.8 kB gzip); `npm audit`: 0 vulnerabilities
- Dev server (site + Worker + local D1) checked in Chromium: home, product (MY, mobile), checkout amount from server — 0 console errors

## Next recommended actions

1. Owner: run Phase 3 locally (README → Local development), push to GitHub.
2. Owner: answer open question 1 (KBZPay account type) and create a free Cloudflare account (needed for R2 in Phase 4).
3. Phase 4: R2 buckets, slip upload + validation, Turnstile, rate limits, `POST /api/orders`, KBZPay details from settings.
   **Adding a payment method to Cloudflare for R2 needs the owner's explicit approval.**
