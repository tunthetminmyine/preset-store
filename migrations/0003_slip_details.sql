-- Phase 4: remember slip size and detected image type (for the storage cap and for Telegram/admin display).
ALTER TABLE payments ADD COLUMN slip_bytes INTEGER NOT NULL DEFAULT 0 CHECK (slip_bytes >= 0);
ALTER TABLE payments ADD COLUMN slip_type TEXT CHECK (slip_type IS NULL OR slip_type IN ('image/jpeg', 'image/png', 'image/webp'));

-- R2 key of the KBZPay QR image in the MEDIA bucket ('' = none yet). Uploaded via admin (Phase 7) or scripts/put-kbzpay-qr.
INSERT INTO settings (key, value) VALUES ('kbzpay_qr_key', '');
