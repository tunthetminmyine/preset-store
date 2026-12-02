# Security Design

_Phase 1 design. Each control is marked as implemented once built and tested. Passing tests ≠ "fully secure"._

## 1. Authentication architecture

| Actor | How they are identified | Where enforced |
|---|---|---|
| Customer | No account. Order access by unguessable order link + email match | Worker |
| Admin (web) | Cloudflare Access with Google login, policy = allowlisted emails | Cloudflare edge **and** Worker (verifies `Cf-Access-Jwt-Assertion` signature, audience, expiry; email must exist in `admin_users` with a role) |
| Admin (Telegram) | `from.id` ∈ two allowlisted Telegram user IDs **and** update from expected group chat ID **and** valid `X-Telegram-Bot-Api-Secret-Token` header | Worker |
| Apps Script mailer | HMAC-SHA256 signature over method, path, timestamp, nonce, body; ±5 min clock window; nonce stored to block replays | Worker |
| Download | 256-bit random token; only SHA-256 hash stored; expiry, revocation, per-item download cap | Worker |

Roles: `owner` (all), `partner` (all except managing admins), `viewer` (reports only). Every admin API checks the role server-side.

## 2. Threats and controls

| Threat | Controls |
|---|---|
| Unauthorized admin access | Access + JWT verification + D1 allowlist; no admin secrets in frontend; audit log |
| Fake payment slips | Human checks real KBZPay history before Approve; no auto-approval; amount & ref shown side-by-side in Telegram |
| Reused payment references | `UNIQUE` index on normalised `txn_ref`; rejected orders keep the ref reserved unless an admin releases it |
| Duplicate / simultaneous approval | Conditional `UPDATE … WHERE status='pending_verification'`, act only when `changes = 1`; all follow-up writes in one `batch` |
| Duplicate fulfilment / emails | Outbox rows have a unique `(order_id, type, attempt_group)` key; Apps Script acks by job ID |
| Public exposure of paid files / slips | Private buckets, no public URLs, Worker streams after checks; slips viewable only via admin endpoint or Telegram |
| SQL injection | Prepared statements only |
| XSS | React escaping; no `dangerouslySetInnerHTML` for user data; strict Content-Security-Policy; email templates escape all inputs |
| CSRF | Admin API requires Access cookie **and** JSON content type + `Origin` check; state-changing routes are POST |
| Spam orders / API abuse | Turnstile on checkout; D1-based per-IP-hash and per-email rate limits; order creation capped per hour |
| Malicious uploads | Magic-byte check (JPEG/PNG/WebP only), 5 MB cap, random object keys, served with `Content-Type` from our whitelist and `Content-Disposition: attachment` |
| Token guessing | 256-bit tokens, constant-time hash compare, rate-limited download endpoint |
| Webhook impersonation | Secret token header + chat ID + user ID checks |
| Unauthorized email sending | Only the Worker creates outbox jobs; mailer API requires HMAC; recipients come only from order records |
| Secret exposure | Wrangler secrets / `.dev.vars` (git-ignored); `.env.example` placeholders only; no secrets in logs |

## 3. Secret management

Secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `MAIL_HMAC_SECRET`, `TURNSTILE_SECRET_KEY`, `DOWNLOAD_TOKEN_PEPPER`.
Rotate on suspicion of leak; rotating `MAIL_HMAC_SECRET` requires updating the Apps Script property at the same time.

## 4. Payment verification rules

1. Open KBZPay app → transaction history. 2. Find a transfer with **the exact amount** and **matching reference**, received
**after** the order time. 3. Only then press Approve. 4. If unsure, press Reject → "Not received" (customer can resubmit).
A slip image alone is never proof of payment.

## 5. Data retention (proposed — confirm with owner)

| Data | Retention |
|---|---|
| Payment slip images | Auto-deleted 180 days after order (R2 lifecycle) |
| Customer name/email, order records | Kept for accounting (proposed 5 years) — review against applicable law before launch |
| IP addresses | Stored only as salted hashes for rate limiting; purged after 30 days |
| Audit logs | 2 years |
| Download tokens | Expire after 7 days; rows purged after 90 days |

## 6. Known limitations

- Customers can share files after downloading; we only prevent access **before** purchase.
- Email "sent" = accepted by Gmail, not proof of inbox delivery.
- Manual verification depends on partners checking KBZPay carefully.
- Free-tier limits: under a traffic spike or attack the site may stop responding until the daily reset rather than billing us.
- Legal review (privacy, consumer protection, KBZPay terms; Myanmar and possibly Thailand rules since operators are in Thailand)
  is required before launch — this document is not legal advice.
