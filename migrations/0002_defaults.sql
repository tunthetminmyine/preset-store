-- Real (non-sample) starting data. Names and emails are edited later in the admin dashboard (Phase 7).

INSERT INTO partners (id, name) VALUES
  ('partner_lightroom', 'Lightroom partner'),
  ('partner_resolve',   'DaVinci Resolve partner');

-- Default rule (assumed, open question #6): the product owner keeps 100% of each sale.
INSERT INTO revenue_share_rules (id, name, owner_share_pct, effective_from) VALUES
  ('rule_default', 'Owner keeps 100%', 100, '2026-01-01T00:00:00.000Z');

INSERT INTO settings (key, value) VALUES
  ('kbzpay_account_name', ''),
  ('kbzpay_phone', ''),
  ('download_link_days', '7'),
  ('download_max_per_file', '10');
