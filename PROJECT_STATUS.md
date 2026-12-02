# Project Status

_Last updated: 2026-12-02 (Phase 2 session 1, updated 15:20)_

## Current phase

**Phase 2 — Frontend & design** (built; waiting for the owner to run it locally and review)

Phase 1 is done except the formal architecture sign-off: the owner said "start phase two" without commenting on the
three changes (Workers instead of Pages, Access login, Apps Script pull). Treated as provisional approval;
**confirm before Phase 3**, because Phase 3 builds on the Worker.

## Completed

### Phase 1
- [x] Brief reviewed, free-tier limits verified, architecture + roadmap + docs written
- [x] Node.js and Git installed on Windows; private repo https://github.com/tunthetminmyine/preset-store
- [x] Local clone at `C:\Users\ERIC\Projects\preset-store` (on `main`, up to date) and connected to Claude

### Phase 2 (2026-12-02)
- [x] Vite + React 19 + TypeScript (strict) + Tailwind CSS 4 setup (`package.json`, `vite.config.ts`, `tsconfig.json`)
- [x] Pages: home, shop (all / Lightroom / Resolve), product page with before/after slider, cart, checkout (KBZPay
      instructions + form + slip picker with validation), order status (with preview-only status switcher),
      about, how to buy, FAQ, terms, privacy, refund, contact, 404
- [x] English / Burmese switch (Unicode, Noto Sans Myanmar via @fontsource, remembered in the browser)
- [x] Mobile layout with menu; dark "cinema" design, teal/amber accents, film grain
- [x] 8 sample products (flagged `isSample`), generated placeholder scene images in `public/samples/`
- [x] Shared logic for later server reuse: `src/shared/pricing.ts` (integer MMK), `src/shared/validation.ts` (checkout rules)
- [x] Tiny built-in router instead of react-router (one dependency fewer)

## Pending

- [x] Owner ran the site locally (desktop + phone over Wi-Fi)
- [ ] Owner: review look & feel and Burmese wording
- [ ] Owner: commit + push Phase 2 to GitHub
- [ ] Owner: confirm the architecture changes (before Phase 3)
- [ ] Owner: brand inputs (store name, logo, fonts) — placeholder name "Preset Store" in `src/client/config.ts`
- [ ] Partners: real product names, prices, descriptions, preview images; review Burmese wording and legal drafts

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

See `CLAUDE.md` §4 (AD-1 … AD-12). Provisionally accepted (see Current phase).
Phase 2 additions: no router library (own ~70-line router); fonts self-hosted via @fontsource npm packages;
before/after previews use a CSS "ungraded" filter until real before/after images exist.

## Open questions for the owner (ask when the relevant phase starts)

1. KBZPay: personal or business/merchant account? Does it allow commercial collection? (before Phase 4)
2. Is `hello@taggerth.com` a full Workspace user or an alias/group? Apps Script must run as a real user. (Phase 6)
3. Are you the Google Workspace super-admin? (Phase 6/7)
4. Partner's Google email (for admin login) and Telegram account (Phase 5/7)
5. Brand assets: logo, store name on the site, preferred fonts (**Phase 2 — needed now**)
6. Default revenue-share rule (assumed: 100% to product owner; shared expenses 50/50) (Phase 7)
7. Payment-slip retention period (proposed: 180 days after order completion) (Phase 4)

## Answered questions

- Domain: preset.taggerth.com (main domain reserved for Tagger business)
- Business email: hello@taggerth.com (Google Workspace, working)
- Partner product ownership: Lightroom → friend; DaVinci Resolve → owner
- No n8n unless necessary; guest checkout only; MMK; English + Burmese
- Owner's computer: Windows (x64); local project path `C:\Users\ERIC\Projects\preset-store`

## Known issues

- Claude's cloud workspace can now download npm packages (fixed 2026-12-02 15:15): Claude runs install/typecheck/test/build
  itself in a copy at /home/claude/work and writes changed files into the owner's folder. Claude still cannot push to
  GitHub or type into the owner's terminal — owner runs git commands.
- Burmese wording written by Claude — a native speaker (owner/partner) should still review it.
- Order page and checkout are preview-only: orders are stored in the browser (`src/client/lib/previewOrders.ts`).

## Testing results (2026-12-02)

- Full toolchain (2026-12-02 15:15): `tsc --noEmit` clean, Vitest 15/15 passed, `vite build` OK (JS 90 kB gzip), `npm audit` 0 vulnerabilities
  (vitest upgraded 3 → 5 to fix tinypool/@vitest/mocker advisories).
- Owner ran `npm install` + `npm run dev` on Windows successfully (Vite 7.3.8), also on the LAN for phone testing.
- Burmese rendering checked with the real Noto Sans Myanmar font: fixed overlapping heading lines, cramped small text,
  letter-spaced labels, oversized QR box on phones.
- Browser run (Playwright/Chromium, 1366×900 and 390×844): home, shop, product, cart, checkout errors, full checkout →
  order page, FAQ, mobile menu — all render, 0 console errors.
- EN/MY dictionaries have identical keys (script check).

## Next recommended actions

1. Owner: run the site locally and review (instructions in README → Local development).
2. Owner: send feedback + brand choices; Claude adjusts.
3. Owner: confirm architecture → start **Phase 3** (Worker + D1 + API).
