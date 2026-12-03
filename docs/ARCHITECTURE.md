# Architecture

Status: **Approved by the owner (2026-12-03, at the start of Phase 3).**

## 1. Big picture

```
                    Customers (Myanmar, mobile-first)
                                 │ HTTPS
                                 ▼
┌──────────────────────────── Cloudflare (free plans) ────────────────────────────┐
│                                                                                  │
│  preset.taggerth.com ──► Worker "preset-store"                                   │
│                           ├─ Static Assets: React SPA (free, unlimited)          │
│                           ├─ /api/*            public API (Hono)                 │
│                           ├─ /api/admin/*      behind Cloudflare Access (Google) │
│                           ├─ /api/telegram/*   Telegram webhook (secret token)   │
│                           ├─ /api/mail/*       Apps Script pull API (HMAC)       │
│                           ├─ /download/:token  download landing + streaming      │
│                           └─ Cron (daily)      housekeeping                      │
│                                 │                                                │
│        ┌────────────────────────┼─────────────────────────┐                      │
│        ▼                        ▼                         ▼                      │
│   D1 "preset-store-db"    R2 preset-products (private)  Turnstile (bot check)    │
│   (orders, products,      R2 preset-slips (private,                              │
│    finance, outbox,        auto-delete lifecycle)                                │
│    audit)                 R2 preset-media (public previews,                      │
│                            served at media.taggerth.com, cached)                 │
└──────────────────────────────────────────────────────────────────────────────────┘
        ▲                                   ▲
        │ Bot API (sendPhoto, editMessage)  │ every 1 min: claim jobs → MailApp.sendEmail → ack
        ▼                                   │
  Telegram private admin group      Google Apps Script (owned by hello@taggerth.com)
  (2 partners, Approve / Reject)
```

## 2. Review of the proposed stack

| Component | Brief proposed | Recommendation | Reason |
|---|---|---|---|
| Frontend | React + Vite + TS + Tailwind | **Keep** | Good fit, large ecosystem |
| Hosting | Cloudflare Pages | **Change → Workers Static Assets** | Cloudflare now recommends Workers for new full-stack projects; new features land there; one deployment instead of Pages + Functions. Trade-off: a Worker custom domain needs the zone on Cloudflare (see §6) |
| Backend | Pages Functions or Workers | **Worker (same project as frontend)** | Single codebase/config |
| Database | D1 | **Keep** | 5 GB free, SQL, migrations, 7-day Time Travel on free |
| Files | R2 | **Keep, 3 buckets** | Only paid-capable component; needs payment method on file |
| Source control | Private GitHub | **Keep** | Free |
| Payment | Manual KBZPay | **Keep** | No gateway fees |
| Notifications | Telegram Bot API | **Keep, direct from Worker** | No n8n |
| Email | Apps Script / MailApp | **Keep, but pull model** | See §4 |
| Bot protection | Turnstile | **Keep** | Free |
| Admin login | (open question) | **Cloudflare Access + Google login** | Free up to 50 users; no password storage |
| Extra libs | — | Hono, Zod, Vitest | Small and Worker-friendly |

Not needed: KV, Queues, Durable Objects, Workflows, n8n, any ORM, any paid email/payment service.

## 3. Payment approval flow

1. `POST /api/orders` (multipart: cart item IDs, name, email, txn ref, slip, Turnstile token).
2. Worker verifies Turnstile, rate limit, slip magic bytes/size, recomputes prices from D1, checks txn ref is unused,
   stores slip in `preset-slips/<orderId>/<random>.jpg`, writes order + items + payment (status `pending_verification`)
   + outbox rows (`order_received` email, `telegram_new_order`) in **one `DB.batch`**.
3. Worker sends Telegram `sendPhoto` (slip bytes from R2) with inline buttons `ap:<orderId>` / `rj:<orderId>`.
   If Telegram fails, the outbox row stays pending and the cron/next request retries.
4. Partner taps **Approve** → Telegram calls webhook → Worker checks secret header, chat ID, `from.id` allowlist →
   `UPDATE payments SET status='approved', approved_by=?, approved_at=? WHERE order_id=? AND status='pending_verification'`
   → only if `changes === 1`: create download tokens, revenue records, delivery email outbox row, audit row (same batch).
   A second tap / duplicate callback / the other partner tapping simultaneously gets `changes === 0` → "Already processed by X".
5. Worker edits the Telegram message (status line, buttons removed).
6. **Reject**: buttons for preset reasons (Amount wrong / Not received / Duplicate slip / Other); customer gets an
   email with a resubmission link (re-upload slip/ref for the same order, txn ref uniqueness still enforced).

## 4. Email: why "pull" instead of "push" to Apps Script

Push (Worker → Apps Script web app) needs the web app deployed with access "Anyone", Apps Script `doPost` can't read
custom HTTP headers (signature must live in the body), and Apps Script replies via a redirect that some HTTP clients
mishandle on POST. Pull avoids all of that:

- A **time-driven trigger** runs `pollOutbox()` every minute inside the hello@taggerth.com account.
- It calls `POST https://preset.taggerth.com/api/mail/claim` with headers `X-Timestamp`, `X-Nonce`, `X-Signature`
  (HMAC-SHA256 over method+path+timestamp+nonce+body using a shared secret). Worker rejects skew > 5 min and reused nonces.
- Worker returns up to N jobs (marks them `claimed`, lease 5 min). Script sends with `MailApp.sendEmail({to, subject, body, htmlBody, name})`,
  then calls `/api/mail/ack` with `sent` or `failed` + error text.
- Unacked claimed jobs return to `pending` after the lease; after 3 failures → `failed` + Telegram alert + admin "Resend" button.
- "Sent" means **accepted by Gmail**, not "in the inbox" — the UI labels it that way.
- Quota: Workspace MailApp ≈ 1,500 recipients/day; script checks `MailApp.getRemainingDailyQuota()` and reports it.
- Delay: up to ~1 minute after approval. Acceptable for this business.

Fallback if Apps Script turns out unsuitable: Cloudflare Email Service sending (requires Workers Paid, ~US$5/month) or a free-tier
transactional provider. Owner approval needed before switching.

## 5. Secure downloads

- On approval: one token per order (covers all purchased items), 32 random bytes, base64url. D1 stores only `SHA-256(token)`.
- Email link: `https://preset.taggerth.com/download/<token>` → **landing page** lists files; each file needs a click.
  Link scanners that pre-fetch URLs only load the landing page and consume nothing.
- File request: `POST /api/download/<token>/<itemId>` → validate hash, expiry (default 7 days), revoked flag, item belongs to order,
  per-item download counter (default max 10) → stream from `preset-products` with `Content-Disposition: attachment`.
- Admin can revoke or regenerate (new token, old one revoked) and resend the email.

## 6. Domain & DNS

Workers custom domains only work on a hostname inside a zone on our Cloudflare account. Therefore, in Phase 8:
`taggerth.com` nameservers move from Namecheap BasicDNS to Cloudflare (domain registration stays at Namecheap, free Cloudflare plan).
All existing records (Google MX, SPF, DKIM, DMARC, verification TXT, any others) are copied and checked **before** switching.
Alternative that avoids moving DNS: Cloudflare Pages + a CNAME at Namecheap — but then Cloudflare Access, the public media custom
domain and future Worker features are harder. **Owner decides in Phase 8.** Development uses `localhost` and `*.workers.dev`.

## 7. Data model (implemented in Phase 3 — `migrations/0001_init.sql` is the source of truth)

`partners` · `admin_users` (email, role, telegram_user_id) · `products` (platform, owner_partner_id, price_mmk, sale_price_mmk,
status, is_bundle, is_sample) · `product_translations` (en/my) · `product_media` · `product_files` (R2 key, size, sha256) ·
`bundle_items` · `coupons` · `counters` (order numbers) · `orders` (public_no, customer name/email, subtotal, discount, total,
payment_status, fulfillment_status) · `order_items` (snapshot: product name, list/unit price, discount share, net, owner_partner_id,
revenue_share_rule_id) · `payments` (txn_ref UNIQUE case-insensitive, slip_key, decided_by, decided_at, rejected_reason) ·
`download_tokens` · `download_events` · `email_outbox` · `telegram_outbox` · `revenue_share_rules` (owner_share_pct, effective_from) ·
`revenue_records` · `expenses` · `settings` · `audit_logs` · `rate_limits`. No separate categories table: `products.platform`
(lightroom / resolve) is the category.

Payment status and fulfillment status are separate columns, per the brief.

## 8. Decision log

| Date | ID | Decision | Status |
|---|---|---|---|
| 2026-12-02 | AD-1…AD-12 | Initial architecture (see CLAUDE.md §4) | Approved 2026-12-03 |
| 2026-12-03 | AD-13 | Public order status uses the random order ID in the URL; email shown masked; no txn ref or internal IDs returned | Implemented (Phase 3) |
| 2026-12-03 | AD-14 | Revenue split: owner gets `owner_share_pct` %, other partner the rest (floor), remainder to owner; rule copied onto each order item at purchase | Implemented (Phase 3) |
| 2026-12-03 | AD-15 | `POST /api/orders` is wired in Phase 4 (needs slip upload + Turnstile); the order service is built and tested now | Done (Phase 4) |
| 2026-12-03 | AD-16 | Order submit checks, in order: request size → rate limit (5 / 15 min per salted IP hash, D1 fixed window) → Turnstile (+hostname in production) → fields → slip magic bytes (JPG/PNG/WebP ≤ 5 MB) → storage cap (slips + product files < 8 GB) → txn ref → R2 put → DB batch; slip deleted again if the DB step fails | Implemented (Phase 4) |
| 2026-12-03 | AD-17 | KBZPay name/phone/QR live in the `settings` table + MEDIA bucket (`npm run kbzpay`), shown via `GET /api/settings/public` and `GET /api/kbzpay-qr`; admin UI in Phase 7 | Implemented (Phase 4) |
| 2026-12-03 | AD-18 | Raw IP addresses are never stored; only salted SHA-256 (secret `IP_HASH_SALT`) | Implemented (Phase 4) |
