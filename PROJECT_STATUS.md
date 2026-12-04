# Project Status

_Last updated: 2026-12-04 17:05 (Phase 8 done — live at https://preset.taggerth.com)_

## Current phase

**LIVE — https://preset.taggerth.com.** Phase 9 real purchase passed end-to-end on 2026-12-04 (114 tests). Next: store@ alias, partner onboarding, real catalogue.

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

### Phase 4 (2026-12-03)
- [x] R2 bindings in `wrangler.jsonc`: SLIPS (preset-slips), PRODUCTS (preset-products), MEDIA (preset-media) — simulated locally
- [x] `migrations/0003_slip_details.sql`: payments.slip_bytes / slip_type, settings.kbzpay_qr_key
- [x] `POST /api/orders` (`src/worker/routes/orders.ts`): size limit, rate limit (5 per 15 min per hashed IP), Turnstile
      (+hostname check in production), field validation (shared rules), slip magic-byte check, 8 GB storage cap,
      txn-ref check, private R2 upload, atomic order creation, slip removed again on failure
- [x] `GET /api/settings/public`, `GET /api/kbzpay-qr`; `npm run kbzpay` script to set name/phone/QR
- [x] Checkout page: real submit (FormData), Turnstile widget, KBZPay details + QR from server, EN/MY error messages
- [x] Order page reads real status from the API (refreshes every 30 s); preview-only browser storage removed
- [x] `.dev.vars` (git-ignored) with Turnstile TEST secret + IP salt; `.dev.vars.example` committed
- [x] `db:reset` explains clearly when the database is locked by a running dev server (Windows EPERM)

### Phase 4 follow-ups (2026-12-03)
- [x] Real KBZPay name (Maung Kyaw Hlaing) + QR set locally via `npm run kbzpay` (QR kept in git-ignored `private/`); phone hidden (`--no-phone`)
- [x] QR shown larger with "Open full size" / "Save QR"; pushed as e7297c0

### Phase 5 (2026-12-04)
- [x] `migrations/0004_telegram.sql`: payments.decision_id, telegram_outbox.last_attempt_at, settings.telegram_chat_id
- [x] `src/worker/lib/telegram.ts` (Bot API client), `services/telegram.ts` (new-order photo + caption + buttons, webhook handling),
      `services/decisions.ts` (approve/reject in one batch guarded by decision_id → double/simultaneous taps safe)
- [x] Approve → payment + order approved, revenue records, `order_approved` email queued, audit, caption "Approved by …", buttons removed
- [x] Reject → 4 reasons (amount / not received / duplicate / other), `order_rejected` email queued
- [x] Webhook: secret header (constant-time), group chat ID check, approver allowlist (admin_users.telegram_user_id), denied taps audited
- [x] Sending: instant after order (waitUntil) + Cron `*/5 * * * *` retries (2-min gap, max 5 attempts); rate_limits cleanup
- [x] Local dev: `npm run telegram:setup` (finds group + people who sent /register), `npm run telegram:poll` (relays taps, runs housekeeping)
- [x] Bot @taggerpreset_bot, group "Preset Order Bot", approver Eric. Partner joins later: add to group → `/register` → rerun setup
- [x] Bug found live & fixed: default `fetch` called as a method → Workers "Illegal invocation"; now wrapped in an arrow function
      (verified in workerd: real call returns Telegram's "Unauthorized" for a fake token)

### Phase 6 (2026-12-04) — pushed (d507094)
- [x] `0005_email_downloads.sql`: mail_nonces, email_outbox.download_token_id
- [x] Pull-model email: Apps Script (`apps-script/Code.gs`, runs as hello@taggerth.com) calls `/api/mail/claim` + `/api/mail/ack`,
      HMAC-SHA256 over METHOD/PATH/TS/NONCE/BODY, ±300 s clock skew, one-time nonces, 5-min lease, 3 attempts → Telegram alert
- [x] EN/MY HTML + text templates (received / approved with link / rejected with reason)
- [x] Download links: 32-byte token (only SHA-256 stored), 7 days, 10 downloads per file, newest email revokes older links,
      bundles include bundled products' files; GET landing page counts nothing, POST streams from R2 as attachment
- [x] Live on owner's PC: PS-000002 → Telegram Approve → `mail:preview` → download page (5 files) → download, 9/10 left

### Phase 7 (2026-12-04)
- [x] `0006_admin.sql`: owner admin hello@taggerth.com, product_files.removed_at, product_media.r2_key/size_bytes
- [x] `/api/admin/*`: Cloudflare Access JWT verified in the Worker (RS256, aud, iss, exp; JWKS cached 10 min) + active
      admin_users row; roles owner / partner / viewer; changes need `X-Preset-Admin: 1`; production without Access config → 503
      (local dev uses DEV_ADMIN_EMAIL)
- [x] Dashboard `/admin` (separate lazy bundle, noindex): Home stats + pending list + failed emails; Orders search/filter,
      detail with slip (sandbox CSP), Approve/Reject, fix email, resend link, retry email, history; Products create/edit
      EN/MY, price/sale, bundle items, publish/hide/archive, download-file upload (≤ 95 MB, private R2), preview images
      (public `/media/…`, magic-byte check); Reports (partner revenue, expense share, profit, best sellers, expenses, CSV
      with formula-injection guard); Settings (KBZPay + QR, link days / downloads per file, partners, revenue split rules,
      admins)
- [x] Coupons UI deferred (schema exists; checkout has no coupon field yet)
- [x] Live on owner's PC: /admin opened, product created → file uploaded → published (in shop) → archived (gone from shop)

### Phase 8 (2026-12-04)
- [x] `npm run cf:setup`: D1 preset-store-db (1756415d-…), R2 preset-slips / preset-products / preset-media, migrations 0001–0006 remote.
      wrangler.jsonc keeps `preview_database_id` = 0000… so local dev keeps its own database.
- [x] wrangler.jsonc = production vars; `.dev.vars` overrides APP_ENV / TURNSTILE_SITE_KEY / SITE_URL locally
- [x] Turnstile widget "Preset Store checkout" (hostname taggerth.com); secret set via `wrangler secret put` by the owner
- [x] `npm run deploy`: build + deploy + secrets (private/production-secrets.json, gitignored) + first-time copy of KBZPay
      name/QR, Telegram group and approvers + Telegram webhook (once the live address answers)
- [x] taggerth.com moved to Cloudflare (Free): 5 Google MX + verification TXT checked one by one; SPF added
      (`v=spf1 include:_spf.google.com ~all`); Namecheap nameservers → denver/emely.ns.cloudflare.com; zone active same hour
- [x] Worker custom domain preset.taggerth.com (HTTPS automatic)
- [x] Zero Trust Free (team dry-mud-57fd.cloudflareaccess.com); Access app "preset" on preset.taggerth.com/admin,
      policy "Store admins" = hello@taggerth.com (one-time PIN). Admin API moved to /admin/api/* so one rule covers it;
      the Worker still verifies the Access JWT (AUD 343de855…)
- [x] Apps Script "Preset Store mailer" in hello@taggerth.com: WORKER_URL + MAIL_HMAC_SECRET script properties,
      testConnection OK (quota 100/day), trigger pollOutbox every minute
- [x] Email delivery fix (2026-12-04 18:00): Gmail rejected every MailApp message ("Message rejected", seen in Admin →
      Email log search) while normal Gmail sends were delivered → Apps Script now sends with GmailApp (scope
      https://mail.google.com/); optional Script Property MAIL_FROM for an alias. DKIM (google._domainkey, 2048-bit)
      added in Cloudflare and "Authenticating email with DKIM" is on. Verified: download email delivered to thetmin64@gmail.com
- [x] Phase 9 first real purchase: PS-000001, 5,000 MMK real KBZPay → Telegram approve → email in Inbox (not spam) → file downloaded by the owner ✅ — store is launch-ready
- [x] telegram:poll / telegram:setup refuse to run while the bot is connected to the live site (protects approvals)
- [x] Verified live: health=production, KBZPay name+QR, real Turnstile key, /admin → Access login, /api/admin 401,
      webhook without secret 401

## Pending

- [x] Owner ran install + db:reset + dev on Windows; Claude verified via the desktop browser pane: /api/health ok, 8 products, quote 49,000 Ks, 0 console errors
- [x] Pushed to GitHub (c711f3a Phase 3, bfbe688 db:reset without Y/n prompt)
- [x] Phase 5 + 6 pushed
- [x] Phase 7 + 8 pushed
- [ ] Owner: log in at /admin, add real products + files; small real KBZPay test purchases (Phase 9)
- [ ] Add partner's Google email to the Access policy "Store admins" + dashboard Settings → Admins
- [ ] store@taggerth.com alias (Admin → user → alternate email; Gmail Send mail as; Script Property MAIL_FROM)
- [ ] DMARC record; consider domain auto-renew (off, expires 2027-10-12)
- [ ] Partner: join the Telegram group, send /register, owner reruns `npm run telegram:setup`
- [ ] Owner: Cloudflare billing notification (guided) — account + payment method added 2026-12-03 by the owner
- [ ] R2 slip lifecycle rule (delete slips after the retention period — open question 7)
- [ ] Owner: brand inputs (store name, logo) — still "Preset Store"
- [ ] Partners: real products/prices/texts; Burmese wording review; legal drafts review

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

See `CLAUDE.md` §4 and `docs/ARCHITECTURE.md` → Decision log (AD-1 … AD-18) + Phase 5 notes above.

## Open questions for the owner (ask when the relevant phase starts)

1. KBZPay: personal or business/merchant account? Does it allow commercial collection? (**before launch**)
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
- In **PowerShell** the owner must type `npm.cmd` (script execution policy blocks `npm.ps1`); in Command Prompt plain `npm` works
- Owner prefers replies in Burmese (mixed with English terms); Claude checks the owner's Terminal via screenshots instead of asking for them
- Architecture approved 2026-12-03

## Known issues / limitations

- Claude works in a cloud copy (`/home/claude/work/preset-store`, npm allowed) and writes changed files into the owner's
  folder. Claude cannot push to GitHub or type in the owner's terminal; the owner runs git commands.
- `@cloudflare/vitest-pool-workers` not used (needs Vitest 4 → npm "edgesOut" install bug). Tests use wrangler's
  `getPlatformProxy` instead — same D1 engine, runs in Node.
- `package.json` overrides `ws` to ^8.22.3 (fixes a high-severity advisory in Miniflare's dependency; dev-only tool).
- Email outbox rows (order_received / order_approved / order_rejected) are queued but not sent until Phase 6.
- After editing `.dev.vars`, restart `npm run dev` (it reads secrets only at start).
- Claude: after copying files to the owner's PC wait a few seconds and verify md5 (stale copies happened once).
- Stop `npm run dev` before `npm run db:reset` — on Windows a running server locks the database files.
- In production the Turnstile hostname must equal `PUBLIC_HOSTNAME` (preset.taggerth.com); test keys report example.com.
- Burmese wording written by Claude — needs native review.

## Testing results

Phase 7 (2026-12-04):
- `npm test`: 113/113 (+25 admin: dev login, unknown email 403, production 503 without Access config, real RS256 JWT
  accepted, wrong aud / expired / wrong issuer / unknown kid / tampered payload / alg none rejected, CSRF header, viewer
  read-only, search with LIKE escaping, dashboard approve once + revenue + audit actor, reject reasons, email fix + resend
  revokes old link, failed-email retry, slip CSP, product validation, active needs files, bundle rules, removed files not
  downloadable, fake image rejected, media path traversal 404, settings, owner-only admins/revenue rules, Yangon ranges,
  expense split, CSV)
- Cloud dev server + Chrome screenshots of all pages: 0 console errors; build OK (admin bundle 14 kB gzip, separate)

Phase 6 (2026-12-04): 88/88 tests; live end-to-end on the owner's PC (see Completed).

Phase 5 (2026-12-04):
- `npm test`: 72/72 (+14 Telegram: photo+buttons sent once, not-configured skip, retry timing + give-up, wrong secret 401,
  stranger denied + audited, other chat denied, malformed data, /whoami, approve effects, second tap "Already approved by",
  3 simultaneous approvals → 1 winner, approve vs reject race → 1 decision, reject with reason, unknown reason)
- Live on owner's PC: PS-000001 posted to the group with slip; owner tapped Approve on phone → payment approved by Eric,
  revenue LR 19,000 / DR 32,000, order_approved email queued, audit payment.approved

(2026-12-03)

Phase 4:
- `npm test`: 58/58 passed (+14: magic bytes, order route success with R2 object + DB row, Turnstile fail, production hostname,
  disguised PDF, >5 MB, field errors, txn reuse with no upload, slip cleanup on failure, rate limit 6th = 429 per IP,
  storage cap 503, browser prices ignored, public settings, QR serving)
- Cloud dev server + Playwright: full checkout with real Turnstile test widget → PS-000001, slip in R2, 0 console errors
- Owner's PC (desktop browser pane, localhost:5173): full checkout → PS-000001, slip in local R2, payment row
  (image/png, 9,599 bytes), order_received email + new_order Telegram outbox rows pending, audit row written
- typecheck clean, build OK, npm audit 0

Phase 3:

- `npm run typecheck` (client + worker configs, strict): clean
- `npm test`: 44/44 passed — pricing 8, validation 7, revenue maths 9, API/DB 20 (catalogue, server pricing incl. ignoring
  browser prices and SQL-injection-style IDs, atomic order creation, price snapshots, sequential order numbers,
  txn-ref reuse incl. different letter case and two simultaneous submits, public status masking, revenue records
  idempotent + historical rule kept, DB CHECK constraints)
- `npm run build`: OK (client JS 88.8 kB gzip); `npm audit`: 0 vulnerabilities
- Dev server (site + Worker + local D1) checked in Chromium: home, product (MY, mobile), checkout amount from server — 0 console errors

## Next recommended actions

1. Phase 9: log in to https://preset.taggerth.com/admin (code to hello@taggerth.com), add one real product, buy it with a small real KBZPay payment, approve in Telegram, confirm the email + download.
2. After launch: coupons UI, partner report details, DKIM/DMARC.
