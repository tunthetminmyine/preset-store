-- Phase 7: admin dashboard.

-- The store owner's dashboard login (Cloudflare Access checks the Google account; this table says what it may do).
-- More people (the partner) are added from the dashboard: Settings → Admins.
INSERT INTO admin_users (id, email, name, role, partner_id) VALUES
  ('adm_owner', 'hello@taggerth.com', 'Eric', 'owner', 'partner_resolve')
  ON CONFLICT DO NOTHING;

-- Removing a product file keeps its row (old download history points to it) but hides it from new downloads.
ALTER TABLE product_files ADD COLUMN removed_at TEXT;

-- Product preview images uploaded from the dashboard live in the MEDIA bucket under this key.
ALTER TABLE product_media ADD COLUMN r2_key TEXT;
ALTER TABLE product_media ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0;
