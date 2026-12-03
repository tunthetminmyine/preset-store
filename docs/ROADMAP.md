# Implementation Roadmap

Each phase ends with: tests run → `PROJECT_STATUS.md` updated → owner review → go/no-go for next phase.

| Phase | Goal | Main outputs | Owner involvement |
|---|---|---|---|
| **1. Preparation & architecture** *(done)* | Agree the plan | Docs, folder skeleton, Git repo, tool installs | Install Node.js + Git, connect project folder, review architecture |
| **2. Frontend & design** *(done, brand pending)* | Clickable store with sample data | React/Vite/TS/Tailwind app; home, collections, product page with before/after slider, cart, checkout UI, order status, info pages, EN/MY switch | Review look & feel on desktop + phone; supply logo/fonts/brand choices if any |
| **3. Backend & database** *(done)* | Real data through the API | Worker + Hono, D1 schema & migrations, product/order APIs, server-side pricing, revenue records, unit tests | Create free Cloudflare account; log in Wrangler once |
| **4. KBZPay checkout & storage** *(current)* | Working checkout | R2 buckets, slip upload & validation, txn-ref uniqueness, Turnstile, rate limits, KBZPay details/QR from settings | **Approve adding payment method to Cloudflare for R2**; provide KBZPay name/number/QR; confirm KBZPay account type allows business collection |
| **5. Telegram approval** | One-tap approve/reject | Bot, webhook, inline buttons, atomic approval, audit, duplicate/simultaneous tests | Create bot in BotFather, create private group, add partner, send IDs |
| **6. Email & downloads** | Hands-free delivery | Apps Script poller, signed API, branded EN/MY HTML+text templates, outbox, retries, download landing page, tokens | Create Apps Script in hello@taggerth.com, approve its permissions once |
| **7. Admin dashboard** | Run the business without code | Cloudflare Access login, products/files upload, orders, resend/regenerate, settings, finance reports, coupons, CSV | Set up Access (guided), add partner emails |
| **8. Production deployment** | Live on preset.taggerth.com | GitHub private repo, preview + production, secrets, webhook, DNS move (with approval), HTTPS, email re-test | **Approve DNS change**; Namecheap login for nameserver switch |
| **9. End-to-end test & launch** | Confidence | Full scripted test purchases, failure drills, backup/restore drill, legal pages review, launch checklist | Do 2–3 real test purchases with small amounts |

## Scope notes / recommended deferrals

- **Coupons and bundles**: schema in Phase 3, admin UI in Phase 7; can launch without them if time is short.
- **Video previews**: start with short muted MP4 loops (≤ 3–5 MB each) in R2 media, or unlisted YouTube embeds to save storage.
- **Revenue-sharing rules**: schema supports per-period percentages from day one; default rule = 100% to product owner,
  shared expenses split 50/50, until the partners decide otherwise.
- **Customer accounts**: not planned (guest checkout only).
