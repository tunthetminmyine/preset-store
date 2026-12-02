# Deployment Guide

_Status: outline written in Phase 1. Steps are filled in and tested as each phase is completed._
**Rule: no production DNS change, payment method, or paid product is activated without the owner's explicit approval.**

## 1. Cloudflare account (Phase 3)

1. Sign up at https://dash.cloudflare.com/sign-up with hello@taggerth.com (or the owner's preferred admin email). Turn on 2FA.
2. Stay on the **Workers Free** plan. Do **not** click "Upgrade to Workers Paid".
3. In the project folder: `npx wrangler login` (opens browser → Allow).

## 2. Database — D1 (Phase 3)

```powershell
npx wrangler d1 create preset-store-db          # copy the printed database_id into wrangler.jsonc
npx wrangler d1 migrations apply preset-store-db --local
npx wrangler d1 migrations apply preset-store-db --remote
```

A separate `preset-store-db-preview` database is used for the preview environment so test orders never touch real records.

## 3. Storage — R2 (Phase 4, needs approval)

R2 requires completing an "R2 subscription" checkout with a payment method, even though usage inside the free tier costs $0.
**Ask the owner before doing this.** Then:

```powershell
npx wrangler r2 bucket create preset-media
npx wrangler r2 bucket create preset-products
npx wrangler r2 bucket create preset-slips
```

- `preset-slips`: add lifecycle rule "delete objects after N days" (N = agreed retention, proposed 180).
- `preset-media`: public access only via custom domain `media.taggerth.com` (after DNS move) — never enable public access on the other two.
- Monitor usage: Dashboard → R2 → Overview (storage, Class A/B ops). App blocks new product uploads above 8 GB total.
- Billing notifications: configure in Dashboard → Manage Account → Notifications where available (verify options at setup time).

## 4. Secrets

```powershell
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put MAIL_HMAC_SECRET
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler secret put DOWNLOAD_TOKEN_PEPPER
```

Non-secret config (chat ID, admin Telegram IDs, Access team domain/AUD) lives in `wrangler.jsonc` `vars` or in the D1 `settings` table.

## 5. Telegram webhook (Phase 5)

```
https://api.telegram.org/bot<TOKEN>/setWebhook
  ?url=https://preset.taggerth.com/api/telegram/webhook
  &secret_token=<TELEGRAM_WEBHOOK_SECRET>
  &allowed_updates=["callback_query","message"]
  &drop_pending_updates=true
```

(Run via a provided script so the token never appears in browser history.) Check with `getWebhookInfo`.

## 6. Google Apps Script (Phase 6)

1. Signed in as hello@taggerth.com → https://script.google.com → New project "Preset Store Mailer".
2. Paste files from `apps-script/`. Project Settings → Script properties: `API_BASE`, `MAIL_HMAC_SECRET`.
3. Run `setup()` once → approve permissions (send email as you, connect to external service).
4. Triggers → time-driven, every minute → `pollOutbox`.
No web-app deployment is required (pull model).

## 7. Domain & DNS (Phase 8 — approval required)

Current state: domain at Namecheap, DNS hosted by Namecheap, Google Workspace mail working.
Plan (needs approval):

1. Export/screenshot **every** current record in Namecheap → Advanced DNS (MX, SPF TXT, DKIM `google._domainkey`, DMARC `_dmarc`,
   Google site-verification TXT, any CNAME/A records). Save to `docs/dns-backup-YYYY-MM-DD.md`.
2. Cloudflare → Add a domain → `taggerth.com` → Free plan. Compare the auto-imported records line-by-line with the backup;
   add anything missing. MX/TXT records are DNS-only (grey cloud) automatically.
3. Namecheap → Domain List → Manage → Nameservers → Custom DNS → the two Cloudflare nameservers. (Registration stays at Namecheap.)
4. Wait for "Active" in Cloudflare. Test mail in/out for hello@taggerth.com; check SPF/DKIM/DMARC with Google Admin Toolbox.
5. Worker → Settings → Domains & Routes → Add Custom Domain `preset.taggerth.com`; R2 `preset-media` → custom domain `media.taggerth.com`.
6. SSL/TLS mode "Full (strict)"; "Always Use HTTPS" on.

Rollback: switch Namecheap nameservers back to "Namecheap BasicDNS" (records there are kept unchanged until we're confident).

## 8. Environments

| Env | URL | DB | Buckets | Telegram |
|---|---|---|---|---|
| Local | http://localhost:5173 | local D1 (Miniflare) | local | test bot (optional) |
| Preview | `preset-store-preview.<sub>.workers.dev` (protected by Access) | preset-store-db-preview | `*-preview` | test group |
| Production | https://preset.taggerth.com | preset-store-db | prod buckets | real admin group |

## 9. Backup & recovery

- **D1 Time Travel**: point-in-time restore up to 7 days back on the free plan: `npx wrangler d1 time-travel restore preset-store-db --timestamp=<ISO>`.
- **Weekly export**: `npx wrangler d1 export preset-store-db --remote --output=backups/db-YYYY-MM-DD.sql` → keep in Google Drive (not in Git).
- **Product files**: master copies stay on the partners' own drives; R2 is a delivery copy.
- **Recovery drill** in Phase 9: restore an export into a fresh local database and verify order counts and totals.
