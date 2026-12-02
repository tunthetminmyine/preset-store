# Project Status

_Last updated: 2026-12-02 (Phase 1 session 1)_

## Current phase

**Phase 1 — Project Preparation & Architecture** (in progress; architecture awaiting owner review)

## Completed

- [x] Reviewed full project brief
- [x] Verified current Cloudflare / Google free-tier limits (see "Verified facts")
- [x] Proposed architecture (`docs/ARCHITECTURE.md`) and roadmap (`docs/ROADMAP.md`)
- [x] Created documentation set: README, CLAUDE, PROJECT_STATUS, DEPLOYMENT, SECURITY
- [x] Created `.gitignore`, `.env.example`, folder skeleton

## Pending in Phase 1

- [x] Owner installed Node.js and Git on Windows (2026-12-02)
- [x] Private GitHub repo created: https://github.com/tunthetminmyine/preset-store — Phase 1 files pushed to `main`
- [ ] Owner clones the repo to `C:\Users\<name>\Projects\preset-store` (local copy for viewing the site)
- [ ] Package installs (npm) enabled for Claude's cloud workspace, so Phase 2 can be built and tested in the cloud
- [ ] Owner reviews & approves architecture changes (Workers instead of Pages, Access for admin login, Apps Script pull model)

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

See `CLAUDE.md` §4 (AD-1 … AD-12). All are **proposed**, not yet approved by the owner.

## Open questions for the owner (ask when the relevant phase starts — don't block Phase 1)

1. KBZPay: personal or business/merchant account? Does it allow commercial collection? (before Phase 4)
2. Is `hello@taggerth.com` a full Workspace user (own mailbox/login) or an alias/group? Apps Script must run as a real user. (Phase 6)
3. Are you the Google Workspace super-admin? (Phase 6/7)
4. Partner's Google email (for admin login) and Telegram account (Phase 5/7)
5. Brand assets: logo, store name on the site, preferred fonts (Phase 2 — placeholders used until provided)
6. Default revenue-share rule (assumed: 100% to product owner; shared expenses 50/50) (Phase 7)
7. Payment-slip retention period (proposed: 180 days after order completion) (Phase 4)

## Answered questions

- Domain: preset.taggerth.com (main domain reserved for Tagger business)
- Business email: hello@taggerth.com (Google Workspace, working)
- Partner product ownership: Lightroom → friend; DaVinci Resolve → owner
- No n8n unless necessary; guest checkout only; MMK; English + Burmese
- Owner's computer: Windows (x64)

## Known issues

- None yet (no code).

## Testing results

- None yet (no code).

## Next recommended actions

1. Owner: install Node.js LTS + Git, create `preset-store` folder, connect it to this Claude chat.
2. Claude: copy files in, initialise Git, verify tooling.
3. Owner: review `docs/ARCHITECTURE.md` changes and approve or object.
4. Then start **Phase 2** (frontend & design with placeholder assets).
