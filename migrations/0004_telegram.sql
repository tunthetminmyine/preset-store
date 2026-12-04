-- Phase 5: Telegram approvals.

-- Which decision (approve/reject tap) won. Later statements in the same batch only run if this matches,
-- so two partners tapping at the same moment can never both "win".
ALTER TABLE payments ADD COLUMN decision_id TEXT;

-- Outbox: when we last tried, so the cron and the instant send never post the same message twice.
ALTER TABLE telegram_outbox ADD COLUMN last_attempt_at TEXT;

-- The private Telegram group that receives orders (set by `npm run telegram:setup`).
INSERT INTO settings (key, value) VALUES ('telegram_chat_id', '');
