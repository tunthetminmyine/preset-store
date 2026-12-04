-- Phase 6: email delivery (Apps Script pull model) and downloads.

-- One-time numbers used by the Apps Script mail poller (stops anyone replaying a captured request).
CREATE TABLE mail_nonces (
  nonce       TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Which download token an email carried (so a resent email can revoke the older link).
ALTER TABLE email_outbox ADD COLUMN download_token_id TEXT REFERENCES download_tokens(id);
