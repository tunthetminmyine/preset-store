-- Preset Store — initial schema (Phase 3).
-- Conventions: money = INTEGER MMK; timestamps = ISO-8601 UTC TEXT; booleans = INTEGER 0/1;
-- ids = random text (see src/worker/lib/ids.ts). Sample/test rows have is_sample = 1.

-- ───────────────────────── People ─────────────────────────

CREATE TABLE partners (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  email        TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Who may use /admin (checked in addition to Cloudflare Access).
CREATE TABLE admin_users (
  id                TEXT PRIMARY KEY,
  email             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name              TEXT NOT NULL,
  role              TEXT NOT NULL CHECK (role IN ('owner', 'partner', 'viewer')),
  partner_id        TEXT REFERENCES partners(id),
  telegram_user_id  INTEGER UNIQUE,
  is_active         INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── Catalogue ─────────────────────────

CREATE TABLE products (
  id                TEXT PRIMARY KEY,
  slug              TEXT NOT NULL UNIQUE,
  platform          TEXT NOT NULL CHECK (platform IN ('lightroom', 'resolve')),
  owner_partner_id  TEXT NOT NULL REFERENCES partners(id),
  price_mmk         INTEGER NOT NULL CHECK (price_mmk >= 0),
  sale_price_mmk    INTEGER CHECK (sale_price_mmk IS NULL OR (sale_price_mmk >= 0 AND sale_price_mmk < price_mmk)),
  status            TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  is_bundle         INTEGER NOT NULL DEFAULT 0 CHECK (is_bundle IN (0, 1)),
  featured          INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0, 1)),
  sort_order        INTEGER NOT NULL DEFAULT 0,
  accent            TEXT NOT NULL DEFAULT '#e8a756',
  file_formats      TEXT NOT NULL DEFAULT '[]',          -- JSON array, e.g. ["XMP","DNG"]
  is_sample         INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_products_status ON products (status, platform, sort_order);

CREATE TABLE product_translations (
  product_id     TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  lang           TEXT NOT NULL CHECK (lang IN ('en', 'my')),
  name           TEXT NOT NULL,
  tagline        TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  compatibility  TEXT NOT NULL DEFAULT '',
  includes_json  TEXT NOT NULL DEFAULT '[]',            -- JSON array of strings
  PRIMARY KEY (product_id, lang)
);

-- Public preview images/videos (R2 "preset-media" from Phase 4; /samples/* for now).
CREATE TABLE product_media (
  id          TEXT PRIMARY KEY,
  product_id  TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'video')),
  url         TEXT NOT NULL,
  before_url  TEXT,                                      -- real "before" image, if any
  alt         TEXT NOT NULL DEFAULT '',
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_product_media_product ON product_media (product_id, sort_order);

-- The paid files (R2 "preset-products", private). Never exposed by URL.
CREATE TABLE product_files (
  id          TEXT PRIMARY KEY,
  product_id  TEXT NOT NULL REFERENCES products(id),
  r2_key      TEXT NOT NULL UNIQUE,
  file_name   TEXT NOT NULL,
  size_bytes  INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256      TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_product_files_product ON product_files (product_id);

-- Which products a bundle contains (for display; the bundle itself is what's sold).
CREATE TABLE bundle_items (
  bundle_id   TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  product_id  TEXT NOT NULL REFERENCES products(id),
  PRIMARY KEY (bundle_id, product_id)
);

CREATE TABLE coupons (
  id             TEXT PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind           TEXT NOT NULL CHECK (kind IN ('percent', 'fixed')),
  value          INTEGER NOT NULL CHECK (value > 0),
  min_total_mmk  INTEGER NOT NULL DEFAULT 0,
  starts_at      TEXT,
  ends_at        TEXT,
  max_uses       INTEGER,
  used_count     INTEGER NOT NULL DEFAULT 0,
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_sample      INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (kind <> 'percent' OR value <= 100)
);

-- ───────────────────────── Orders & payments ─────────────────────────

-- Human-friendly order numbers (PS-000001 …).
CREATE TABLE counters (
  name   TEXT PRIMARY KEY,
  value  INTEGER NOT NULL
);
INSERT INTO counters (name, value) VALUES ('order_no', 0);

CREATE TABLE orders (
  id                  TEXT PRIMARY KEY,                  -- random, used in URLs
  public_no           TEXT NOT NULL UNIQUE,              -- PS-000128, shown to people
  customer_name       TEXT NOT NULL,
  customer_email      TEXT NOT NULL,
  lang                TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'my')),
  subtotal_mmk        INTEGER NOT NULL CHECK (subtotal_mmk >= 0),
  discount_mmk        INTEGER NOT NULL DEFAULT 0 CHECK (discount_mmk >= 0),
  total_mmk           INTEGER NOT NULL CHECK (total_mmk >= 0),
  coupon_id           TEXT REFERENCES coupons(id),
  payment_status      TEXT NOT NULL DEFAULT 'pending_verification'
                        CHECK (payment_status IN ('pending_verification', 'approved', 'rejected')),
  fulfillment_status  TEXT NOT NULL DEFAULT 'not_started'
                        CHECK (fulfillment_status IN ('not_started', 'email_queued', 'email_sent')),
  is_sample           INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (total_mmk = subtotal_mmk - discount_mmk)
);
CREATE INDEX idx_orders_status ON orders (payment_status, created_at);
CREATE INDEX idx_orders_email ON orders (customer_email);

-- Snapshot of what was bought, at the price and owner of that moment.
CREATE TABLE order_items (
  id                     TEXT PRIMARY KEY,
  order_id               TEXT NOT NULL REFERENCES orders(id),
  product_id             TEXT NOT NULL REFERENCES products(id),
  product_name           TEXT NOT NULL,                  -- English name at purchase time
  owner_partner_id       TEXT NOT NULL REFERENCES partners(id),
  list_price_mmk         INTEGER NOT NULL CHECK (list_price_mmk >= 0),
  unit_price_mmk         INTEGER NOT NULL CHECK (unit_price_mmk >= 0),   -- after sale price
  discount_mmk           INTEGER NOT NULL DEFAULT 0 CHECK (discount_mmk >= 0), -- share of coupon
  net_mmk                INTEGER NOT NULL CHECK (net_mmk >= 0),
  revenue_share_rule_id  TEXT NOT NULL REFERENCES revenue_share_rules(id),
  UNIQUE (order_id, product_id),
  CHECK (net_mmk = unit_price_mmk - discount_mmk)
);
CREATE INDEX idx_order_items_order ON order_items (order_id);

CREATE TABLE payments (
  id               TEXT PRIMARY KEY,
  order_id         TEXT NOT NULL UNIQUE REFERENCES orders(id),
  method           TEXT NOT NULL DEFAULT 'kbzpay' CHECK (method IN ('kbzpay')),
  txn_ref          TEXT NOT NULL UNIQUE COLLATE NOCASE,  -- one KBZPay transaction = one order
  amount_mmk       INTEGER NOT NULL CHECK (amount_mmk >= 0),
  slip_key         TEXT,                                 -- R2 "preset-slips" key (Phase 4)
  status           TEXT NOT NULL DEFAULT 'pending_verification'
                     CHECK (status IN ('pending_verification', 'approved', 'rejected')),
  decided_by       TEXT REFERENCES admin_users(id),
  decided_at       TEXT,
  rejected_reason  TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── Delivery ─────────────────────────

CREATE TABLE download_tokens (
  id          TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES orders(id),
  token_hash  TEXT NOT NULL UNIQUE,                      -- SHA-256 of the token; the token itself is never stored
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_download_tokens_order ON download_tokens (order_id);

CREATE TABLE download_events (
  id             TEXT PRIMARY KEY,
  token_id       TEXT NOT NULL REFERENCES download_tokens(id),
  order_item_id  TEXT NOT NULL REFERENCES order_items(id),
  file_id        TEXT NOT NULL REFERENCES product_files(id),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_download_events_item ON download_events (token_id, order_item_id);

-- ───────────────────────── Outboxes (retry-safe side effects) ─────────────────────────

CREATE TABLE email_outbox (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('order_received', 'order_approved', 'order_rejected', 'links_resent')),
  order_id     TEXT REFERENCES orders(id),
  to_email     TEXT NOT NULL,
  lang         TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'my')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'sent', 'failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  lease_until  TEXT,
  last_error   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at      TEXT
);
CREATE INDEX idx_email_outbox_status ON email_outbox (status, created_at);

CREATE TABLE telegram_outbox (
  id                   TEXT PRIMARY KEY,
  kind                 TEXT NOT NULL CHECK (kind IN ('new_order', 'alert')),
  order_id             TEXT REFERENCES orders(id),
  payload_json         TEXT NOT NULL DEFAULT '{}',
  status               TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts             INTEGER NOT NULL DEFAULT 0,
  last_error           TEXT,
  telegram_message_id  INTEGER,
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at              TEXT
);
CREATE INDEX idx_telegram_outbox_status ON telegram_outbox (status, created_at);

-- ───────────────────────── Money between partners ─────────────────────────

-- owner_share_pct = % of each sale's net that goes to the product owner; the rest to the other partner.
-- The rule in force at purchase time is copied onto each order item, so later changes never rewrite history.
CREATE TABLE revenue_share_rules (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  owner_share_pct  INTEGER NOT NULL CHECK (owner_share_pct BETWEEN 0 AND 100),
  effective_from   TEXT NOT NULL,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Written when a payment is approved: who earned how much from each item.
CREATE TABLE revenue_records (
  id             TEXT PRIMARY KEY,
  order_id       TEXT NOT NULL REFERENCES orders(id),
  order_item_id  TEXT NOT NULL REFERENCES order_items(id),
  partner_id     TEXT NOT NULL REFERENCES partners(id),
  amount_mmk     INTEGER NOT NULL CHECK (amount_mmk >= 0),
  rule_id        TEXT NOT NULL REFERENCES revenue_share_rules(id),
  is_sample      INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (order_item_id, partner_id)
);
CREATE INDEX idx_revenue_records_partner ON revenue_records (partner_id, created_at);

CREATE TABLE expenses (
  id                  TEXT PRIMARY KEY,
  spent_on            TEXT NOT NULL,                     -- YYYY-MM-DD
  description         TEXT NOT NULL,
  amount_mmk          INTEGER NOT NULL CHECK (amount_mmk > 0),
  paid_by_partner_id  TEXT NOT NULL REFERENCES partners(id),
  split               TEXT NOT NULL DEFAULT 'equal' CHECK (split IN ('equal', 'payer_only')),
  is_sample           INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0, 1)),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────── Operations ─────────────────────────

CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE audit_logs (
  id           TEXT PRIMARY KEY,
  actor        TEXT NOT NULL,                            -- 'customer', 'system', 'telegram:<id>', admin email …
  action       TEXT NOT NULL,                            -- e.g. 'order.created', 'payment.approved'
  entity_type  TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_audit_entity ON audit_logs (entity_type, entity_id, created_at);

CREATE TABLE rate_limits (
  key           TEXT PRIMARY KEY,                        -- e.g. 'order:<ip-hash>'
  count         INTEGER NOT NULL,
  window_start  TEXT NOT NULL
);
