// /api/admin/* — the dashboard API. Every request must pass the Access login check AND be an active row in
// admin_users. Roles: owner = everything; partner = everything except managing admins; viewer = read only.
// Requests that change something must carry the X-Preset-Admin header (blocks cross-site form posts).
import { Hono } from 'hono';
import type { Context, Next } from 'hono';
import { z } from 'zod';
import { authenticateAdminRequest } from '../lib/access';
import { ApiError, fail, ok } from '../lib/http';
import { newId } from '../lib/ids';
import { IMAGE_EXT, sniffImage, storedBytes, STORAGE_LIMIT_BYTES } from '../lib/security';
import type { Fetcher } from '../lib/telegram';
import { buildReport, ordersCsv, yangonRange, yangonToday } from '../services/admin-reports';
import { approvePayment, isRejectReason, rejectPayment } from '../services/decisions';
import type { DecisionResult } from '../services/decisions';

export type Role = 'owner' | 'partner' | 'viewer';
export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  partnerId: string | null;
}
type AdminEnv = { Bindings: Env; Variables: { admin: AdminUser } };
type C = Context<AdminEnv>;

/** Largest product file accepted through the dashboard (Workers request limit is 100 MB on the free plan). */
export const MAX_PRODUCT_FILE_BYTES = 95 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const now = () => new Date().toISOString();

function audit(db: D1Database, admin: AdminUser, action: string, type: string, id: string, details: Record<string, unknown> = {}) {
  return db
    .prepare(`INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(newId('aud'), `admin:${admin.email}`, action, type, id, JSON.stringify(details));
}

async function body<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ApiError(400, 'VALIDATION', first ? `${first.path.join('.') || 'body'}: ${first.message}` : 'Invalid input.');
  }
  return parsed.data;
}

function requireRole(c: C, roles: Role[]) {
  if (!roles.includes(c.get('admin').role)) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission for this.');
}

/** A safe file name for Content-Disposition / R2 keys. Keeps letters, numbers, dot, dash, underscore, space. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const cleaned = base.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}._\- ]+/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
  return cleaned && !/^\.+$/.test(cleaned) ? cleaned : 'file';
}

async function decisionResponse(c: C, r: DecisionResult) {
  if (r.outcome === 'done') return ok(c, { status: r.status });
  if (r.outcome === 'not_found') return fail(c, 404, 'NOT_FOUND', 'Order not found.');
  return fail(c, 409, 'ALREADY_DECIDED', `Already ${r.status.replace('_', ' ')}${r.byName ? ` by ${r.byName}` : ''}.`);
}

// ───────────────────────── Product payload ─────────────────────────

const text = (max: number) => z.string().trim().max(max);
const translation = z.object({
  name: text(120).min(1),
  tagline: text(200).default(''),
  description: text(4000).default(''),
  compatibility: text(300).default(''),
  includes: z.array(text(200).min(1)).max(20).default([]),
});
const productInput = z
  .object({
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'use lowercase letters, numbers and dashes').max(80),
    platform: z.enum(['lightroom', 'resolve']),
    ownerPartnerId: z.string().min(1).max(64),
    priceMmk: z.number().int().min(0).max(100_000_000),
    salePriceMmk: z.number().int().min(0).nullable().default(null),
    status: z.enum(['draft', 'active', 'archived']),
    isBundle: z.boolean().default(false),
    bundleItems: z.array(z.string().min(1).max(64)).max(50).default([]),
    featured: z.boolean().default(false),
    sortOrder: z.number().int().min(-100000).max(100000).default(0),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#e8a756'),
    fileFormats: z.array(z.string().trim().min(1).max(12)).max(10).default([]),
    en: translation,
    my: translation.partial().default({}),
  })
  .refine((p) => p.salePriceMmk === null || p.salePriceMmk < p.priceMmk, { message: 'sale price must be lower than the price', path: ['salePriceMmk'] })
  .refine((p) => !p.isBundle || p.bundleItems.length > 0 || p.status !== 'active', { message: 'an active bundle needs at least one product', path: ['bundleItems'] });
type ProductInput = z.infer<typeof productInput>;

function productStatements(db: D1Database, id: string, p: ProductInput, isNew: boolean): D1PreparedStatement[] {
  const at = now();
  const main = isNew
    ? db
        .prepare(
          `INSERT INTO products (id, slug, platform, owner_partner_id, price_mmk, sale_price_mmk, status, is_bundle, featured, sort_order, accent, file_formats, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, p.slug, p.platform, p.ownerPartnerId, p.priceMmk, p.salePriceMmk, p.status, p.isBundle ? 1 : 0, p.featured ? 1 : 0, p.sortOrder, p.accent, JSON.stringify(p.fileFormats), at, at)
    : db
        .prepare(
          `UPDATE products SET slug = ?, platform = ?, owner_partner_id = ?, price_mmk = ?, sale_price_mmk = ?, status = ?, is_bundle = ?, featured = ?,
                  sort_order = ?, accent = ?, file_formats = ?, updated_at = ? WHERE id = ?`,
        )
        .bind(p.slug, p.platform, p.ownerPartnerId, p.priceMmk, p.salePriceMmk, p.status, p.isBundle ? 1 : 0, p.featured ? 1 : 0, p.sortOrder, p.accent, JSON.stringify(p.fileFormats), at, id);
  const tr = (lang: 'en' | 'my', t: Partial<z.infer<typeof translation>>) =>
    db
      .prepare(
        `INSERT INTO product_translations (product_id, lang, name, tagline, description, compatibility, includes_json) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(product_id, lang) DO UPDATE SET name = excluded.name, tagline = excluded.tagline, description = excluded.description,
           compatibility = excluded.compatibility, includes_json = excluded.includes_json`,
      )
      .bind(id, lang, t.name || p.en.name, t.tagline ?? '', t.description ?? '', t.compatibility ?? '', JSON.stringify(t.includes ?? []));
  const bundle = p.isBundle ? [...new Set(p.bundleItems.filter((b) => b !== id))] : [];
  return [
    main,
    tr('en', p.en),
    tr('my', p.my),
    db.prepare(`DELETE FROM bundle_items WHERE bundle_id = ?`).bind(id),
    ...bundle.map((b) => db.prepare(`INSERT INTO bundle_items (bundle_id, product_id) VALUES (?, ?)`).bind(id, b)),
  ];
}

async function checkProductRefs(db: D1Database, p: ProductInput, selfId: string | null) {
  const partner = await db.prepare(`SELECT 1 FROM partners WHERE id = ?`).bind(p.ownerPartnerId).first();
  if (!partner) throw new ApiError(400, 'VALIDATION', 'ownerPartnerId: unknown partner');
  const clash = await db.prepare(`SELECT id FROM products WHERE slug = ? AND id <> ?`).bind(p.slug, selfId ?? '').first();
  if (clash) throw new ApiError(409, 'SLUG_TAKEN', 'slug: another product already uses this web address');
  if (p.isBundle && p.bundleItems.length) {
    const ids = [...new Set(p.bundleItems)];
    const { results } = await db
      .prepare(`SELECT id FROM products WHERE is_bundle = 0 AND id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids)
      .all<{ id: string }>();
    if (results.length !== ids.filter((i) => i !== selfId).length) throw new ApiError(400, 'VALIDATION', 'bundleItems: unknown product (or a bundle inside a bundle)');
  }
}

async function listAdminProducts(db: D1Database) {
  const [products, translations, media, files, bundles, sales] = await db.batch([
    db.prepare(
      `SELECT id, slug, platform, owner_partner_id, price_mmk, sale_price_mmk, status, is_bundle, featured, sort_order, accent, file_formats, is_sample, updated_at
         FROM products ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, sort_order, created_at`,
    ),
    db.prepare(`SELECT product_id, lang, name, tagline, description, compatibility, includes_json FROM product_translations`),
    db.prepare(`SELECT id, product_id, url, r2_key, before_url, sort_order FROM product_media WHERE kind = 'image' ORDER BY sort_order`),
    db.prepare(`SELECT id, product_id, file_name, size_bytes, created_at FROM product_files WHERE removed_at IS NULL ORDER BY created_at`),
    db.prepare(`SELECT bundle_id, product_id FROM bundle_items`),
    db.prepare(
      `SELECT oi.product_id, COUNT(*) AS sold, SUM(oi.net_mmk) AS net FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.payment_status = 'approved' GROUP BY oi.product_id`,
    ),
  ]);
  type T = { product_id: string; lang: 'en' | 'my'; name: string; tagline: string; description: string; compatibility: string; includes_json: string };
  const tr = (r: T | undefined) =>
    r ? { name: r.name, tagline: r.tagline, description: r.description, compatibility: r.compatibility, includes: JSON.parse(r.includes_json || '[]') as string[] } : null;
  const all = (x: D1Result | undefined) => (x?.results ?? []) as Record<string, unknown>[];
  return all(products).map((p) => {
    const id = p.id as string;
    const sale = all(sales).find((s) => s.product_id === id);
    return {
      id,
      slug: p.slug,
      platform: p.platform,
      ownerPartnerId: p.owner_partner_id,
      priceMmk: p.price_mmk,
      salePriceMmk: p.sale_price_mmk,
      status: p.status,
      isBundle: p.is_bundle === 1,
      featured: p.featured === 1,
      sortOrder: p.sort_order,
      accent: p.accent,
      fileFormats: JSON.parse((p.file_formats as string) || '[]') as string[],
      isSample: p.is_sample === 1,
      updatedAt: p.updated_at,
      en: tr((translations?.results as T[]).find((t) => t.product_id === id && t.lang === 'en')),
      my: tr((translations?.results as T[]).find((t) => t.product_id === id && t.lang === 'my')),
      images: all(media).filter((m) => m.product_id === id).map((m) => ({ id: m.id, url: m.url, beforeUrl: (m.before_url as string | null) ?? null, uploaded: !!m.r2_key })),
      files: all(files).filter((f) => f.product_id === id).map((f) => ({ id: f.id, fileName: f.file_name, sizeBytes: f.size_bytes, createdAt: f.created_at })),
      bundleItems: all(bundles).filter((b) => b.bundle_id === id).map((b) => b.product_id as string),
      sold: (sale?.sold as number) ?? 0,
      salesMmk: (sale?.net as number) ?? 0,
    };
  });
}

async function getSettingsMap(db: D1Database): Promise<Record<string, string>> {
  const { results } = await db.prepare(`SELECT key, value FROM settings`).all<{ key: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

// ───────────────────────── The app ─────────────────────────

export function createAdminApp(deps: { accessFetch?: Fetcher } = {}) {
  const app = new Hono<AdminEnv>();

  // 1. Who is this? (Access JWT → admin_users)
  app.use('*', async (c: C, next: Next) => {
    const auth = await authenticateAdminRequest(c.env, c.req.raw, deps.accessFetch);
    if (!auth.ok) return fail(c, auth.status, auth.status === 401 ? 'UNAUTHENTICATED' : 'NOT_CONFIGURED', auth.reason);
    const row = await c.env.DB.prepare(`SELECT id, email, name, role, partner_id FROM admin_users WHERE email = ? AND is_active = 1`)
      .bind(auth.identity.email)
      .first<{ id: string; email: string; name: string; role: Role; partner_id: string | null }>();
    if (!row) return fail(c, 403, 'NOT_AN_ADMIN', `${auth.identity.email} is not allowed to use the dashboard. Ask the owner to add you.`);
    c.set('admin', { id: row.id, email: row.email, name: row.name, role: row.role, partnerId: row.partner_id });

    // 2. Changes: same-site only + not for viewers.
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      if (c.req.header('x-preset-admin') !== '1') return fail(c, 403, 'CSRF', 'Missing dashboard header.');
      if (row.role === 'viewer') return fail(c, 403, 'FORBIDDEN', 'Viewers can only look, not change things.');
    }
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex');
  });

  app.get('/me', (c) => ok(c, { admin: c.get('admin') }));

  // ── Home ──
  app.get('/stats', async (c) => {
    const db = c.env.DB;
    const today = yangonToday();
    const month = `${today.slice(0, 8)}01`;
    const t = yangonRange(today, today);
    const m = yangonRange(month, today);
    const [pending, todayRow, monthRow, failed, storage] = await Promise.all([
      db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE payment_status = 'pending_verification'`).first<{ n: number }>(),
      db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(o.total_mmk),0) AS total FROM orders o JOIN payments p ON p.order_id = o.id
                   WHERE o.payment_status = 'approved' AND o.is_sample = 0 AND p.decided_at >= ? AND p.decided_at < ?`).bind(t.fromIso, t.toIso).first<{ n: number; total: number }>(),
      db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(o.total_mmk),0) AS total FROM orders o JOIN payments p ON p.order_id = o.id
                   WHERE o.payment_status = 'approved' AND o.is_sample = 0 AND p.decided_at >= ? AND p.decided_at < ?`).bind(m.fromIso, m.toIso).first<{ n: number; total: number }>(),
      db.prepare(`SELECT COUNT(*) AS n FROM email_outbox WHERE status = 'failed'`).first<{ n: number }>(),
      storedBytes(db),
    ]);
    return ok(c, {
      pendingOrders: pending?.n ?? 0,
      today: { orders: todayRow?.n ?? 0, salesMmk: todayRow?.total ?? 0 },
      month: { orders: monthRow?.n ?? 0, salesMmk: monthRow?.total ?? 0 },
      failedEmails: failed?.n ?? 0,
      storage: { usedBytes: storage, limitBytes: STORAGE_LIMIT_BYTES },
    });
  });

  // ── Orders ──
  app.get('/orders', async (c) => {
    const status = c.req.query('status') ?? '';
    const q = (c.req.query('q') ?? '').trim().slice(0, 100);
    const limit = Math.min(Math.max(Number(c.req.query('limit')) || 50, 1), 100);
    const offset = Math.max(Number(c.req.query('offset')) || 0, 0);
    const statusOk = ['', 'pending_verification', 'approved', 'rejected'].includes(status) ? status : '';
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const where = `WHERE (? = '' OR o.payment_status = ?)
                     AND (? = '' OR o.public_no LIKE ? ESCAPE '\\' OR o.customer_email LIKE ? ESCAPE '\\' OR o.customer_name LIKE ? ESCAPE '\\' OR p.txn_ref LIKE ? ESCAPE '\\')`;
    const args = [statusOk, statusOk, q, like, like, like, like];
    const [rows, count] = await c.env.DB.batch([
      c.env.DB.prepare(
        `SELECT o.id, o.public_no, o.customer_name, o.customer_email, o.total_mmk, o.payment_status, o.fulfillment_status, o.created_at, o.is_sample,
                p.txn_ref, (SELECT group_concat(product_name, ', ') FROM order_items WHERE order_id = o.id) AS items
           FROM orders o JOIN payments p ON p.order_id = o.id ${where}
          ORDER BY o.created_at DESC LIMIT ? OFFSET ?`,
      ).bind(...args, limit, offset),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM orders o JOIN payments p ON p.order_id = o.id ${where}`).bind(...args),
    ]);
    const list = ((rows?.results ?? []) as Record<string, string | number>[]).map((r) => ({
      id: r.id,
      publicNo: r.public_no,
      customerName: r.customer_name,
      customerEmail: r.customer_email,
      totalMmk: r.total_mmk,
      paymentStatus: r.payment_status,
      fulfillmentStatus: r.fulfillment_status,
      createdAt: r.created_at,
      isSample: r.is_sample === 1,
      txnRef: r.txn_ref,
      items: r.items ?? '',
    }));
    return ok(c, { orders: list, total: (count?.results[0] as { n: number } | undefined)?.n ?? 0 });
  });

  app.get('/orders/:id', async (c) => {
    const id = c.req.param('id');
    const db = c.env.DB;
    const [o, items, emails, tokens, files, logs] = await db.batch([
      db.prepare(
        `SELECT o.*, p.txn_ref, p.amount_mmk, p.slip_key, p.slip_type, p.slip_bytes, p.status AS pay_status, p.decided_at, p.rejected_reason, a.name AS decided_by_name
           FROM orders o JOIN payments p ON p.order_id = o.id LEFT JOIN admin_users a ON a.id = p.decided_by WHERE o.id = ?`,
      ).bind(id),
      db.prepare(`SELECT id, product_id, product_name, owner_partner_id, list_price_mmk, unit_price_mmk, discount_mmk, net_mmk FROM order_items WHERE order_id = ? ORDER BY rowid`).bind(id),
      db.prepare(`SELECT id, kind, to_email, status, attempts, last_error, created_at, sent_at FROM email_outbox WHERE order_id = ? ORDER BY created_at`).bind(id),
      db.prepare(
        `SELECT t.id, t.expires_at, t.revoked_at, t.created_at, (SELECT COUNT(*) FROM download_events e WHERE e.token_id = t.id) AS downloads
           FROM download_tokens t WHERE t.order_id = ? ORDER BY t.created_at`,
      ).bind(id),
      db.prepare(
        `SELECT f.file_name, COUNT(e.id) AS n FROM download_events e JOIN download_tokens t ON t.id = e.token_id JOIN product_files f ON f.id = e.file_id
          WHERE t.order_id = ? GROUP BY f.id ORDER BY f.file_name`,
      ).bind(id),
      db.prepare(`SELECT actor, action, details_json, created_at FROM audit_logs WHERE entity_type = 'order' AND entity_id = ? ORDER BY created_at`).bind(id),
    ]);
    const r = o?.results[0] as Record<string, string | number | null> | undefined;
    if (!r) return fail(c, 404, 'NOT_FOUND', 'Order not found.');
    return ok(c, {
      order: {
        id: r.id,
        publicNo: r.public_no,
        customerName: r.customer_name,
        customerEmail: r.customer_email,
        lang: r.lang,
        subtotalMmk: r.subtotal_mmk,
        discountMmk: r.discount_mmk,
        totalMmk: r.total_mmk,
        paymentStatus: r.payment_status,
        fulfillmentStatus: r.fulfillment_status,
        createdAt: r.created_at,
        isSample: r.is_sample === 1,
        payment: { txnRef: r.txn_ref, amountMmk: r.amount_mmk, hasSlip: !!r.slip_key, decidedAt: r.decided_at, decidedBy: r.decided_by_name, rejectedReason: r.rejected_reason },
      },
      items: (items?.results ?? []).map((i) => {
        const x = i as Record<string, string | number>;
        return { id: x.id, productId: x.product_id, name: x.product_name, ownerPartnerId: x.owner_partner_id, listPriceMmk: x.list_price_mmk, unitPriceMmk: x.unit_price_mmk, discountMmk: x.discount_mmk, netMmk: x.net_mmk };
      }),
      emails: (emails?.results ?? []).map((e) => {
        const x = e as Record<string, string | number | null>;
        return { id: x.id, kind: x.kind, to: x.to_email, status: x.status, attempts: x.attempts, lastError: x.last_error, createdAt: x.created_at, sentAt: x.sent_at };
      }),
      links: (tokens?.results ?? []).map((t) => {
        const x = t as Record<string, string | number | null>;
        return { id: x.id, expiresAt: x.expires_at, revokedAt: x.revoked_at, createdAt: x.created_at, downloads: x.downloads };
      }),
      downloads: (files?.results ?? []).map((f) => ({ fileName: (f as { file_name: string }).file_name, count: (f as { n: number }).n })),
      history: (logs?.results ?? []).map((l) => {
        const x = l as Record<string, string>;
        return { actor: x.actor, action: x.action, details: JSON.parse(x.details_json || '{}') as Record<string, unknown>, at: x.created_at };
      }),
    });
  });

  /** The payment screenshot (private). Served with a sandbox CSP so an image can never run code. */
  app.get('/orders/:id/slip', async (c) => {
    const row = await c.env.DB.prepare(`SELECT slip_key, slip_type FROM payments WHERE order_id = ?`).bind(c.req.param('id')).first<{ slip_key: string | null; slip_type: string | null }>();
    const obj = row?.slip_key ? await c.env.SLIPS.get(row.slip_key) : null;
    if (!obj) return fail(c, 404, 'NOT_FOUND', 'No screenshot (it may have been deleted after the retention period).');
    return new Response(obj.body, {
      headers: {
        'Content-Type': row?.slip_type && /^image\/(jpeg|png|webp)$/.test(row.slip_type) ? row.slip_type : 'application/octet-stream',
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.post('/orders/:id/approve', async (c) => {
    requireRole(c, ['owner', 'partner']);
    const a = c.get('admin');
    return decisionResponse(c, await approvePayment(c.env.DB, c.req.param('id'), { adminId: a.id, name: a.name, actor: `admin:${a.email}` }));
  });

  app.post('/orders/:id/reject', async (c) => {
    requireRole(c, ['owner', 'partner']);
    const { reason } = await body(c, z.object({ reason: z.string() }));
    if (!isRejectReason(reason)) return fail(c, 400, 'VALIDATION', 'Unknown reason.');
    const a = c.get('admin');
    return decisionResponse(c, await rejectPayment(c.env.DB, c.req.param('id'), reason, { adminId: a.id, name: a.name, actor: `admin:${a.email}` }));
  });

  /** Fix a mistyped customer email (before resending the links). */
  app.put('/orders/:id/email', async (c) => {
    const { email } = await body(c, z.object({ email: z.string().trim().toLowerCase().email().max(254) }));
    const id = c.req.param('id');
    const old = await c.env.DB.prepare(`SELECT customer_email FROM orders WHERE id = ?`).bind(id).first<{ customer_email: string }>();
    if (!old) return fail(c, 404, 'NOT_FOUND', 'Order not found.');
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE orders SET customer_email = ?, updated_at = ? WHERE id = ?`).bind(email, now(), id),
      audit(c.env.DB, c.get('admin'), 'order.email_changed', 'order', id, { from: old.customer_email, to: email }),
    ]);
    return ok(c, { email });
  });

  /** Send a fresh download link (older links stop working when the new email is prepared). */
  app.post('/orders/:id/resend', async (c) => {
    const id = c.req.param('id');
    const o = await c.env.DB.prepare(`SELECT customer_email, lang, public_no, payment_status FROM orders WHERE id = ?`).bind(id).first<{ customer_email: string; lang: string; public_no: string; payment_status: string }>();
    if (!o) return fail(c, 404, 'NOT_FOUND', 'Order not found.');
    if (o.payment_status !== 'approved') return fail(c, 409, 'NOT_APPROVED', 'Only approved orders have download links.');
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO email_outbox (id, kind, order_id, to_email, lang, payload_json) VALUES (?, 'links_resent', ?, ?, ?, ?)`)
        .bind(newId('eml'), id, o.customer_email, o.lang, JSON.stringify({ publicNo: o.public_no })),
      c.env.DB.prepare(`UPDATE orders SET fulfillment_status = 'email_queued', updated_at = ? WHERE id = ?`).bind(now(), id),
      audit(c.env.DB, c.get('admin'), 'order.links_resent', 'order', id, { to: o.customer_email }),
    ]);
    return ok(c, { queued: true });
  });

  app.post('/emails/:id/retry', async (c) => {
    const res = await c.env.DB.prepare(`UPDATE email_outbox SET status = 'pending', attempts = 0, last_error = NULL, lease_until = NULL WHERE id = ? AND status = 'failed'`)
      .bind(c.req.param('id'))
      .run();
    if (res.meta.changes !== 1) return fail(c, 409, 'NOT_FAILED', 'Only failed emails can be retried.');
    return ok(c, { queued: true });
  });

  app.get('/emails/failed', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT e.id, e.kind, e.to_email, e.attempts, e.last_error, e.created_at, o.id AS order_id, o.public_no
         FROM email_outbox e LEFT JOIN orders o ON o.id = e.order_id WHERE e.status = 'failed' ORDER BY e.created_at DESC LIMIT 50`,
    ).all<Record<string, string | number | null>>();
    return ok(c, { emails: results.map((r) => ({ id: r.id, kind: r.kind, to: r.to_email, attempts: r.attempts, lastError: r.last_error, createdAt: r.created_at, orderId: r.order_id, publicNo: r.public_no })) });
  });

  // ── Products ──
  app.get('/products', async (c) => ok(c, { products: await listAdminProducts(c.env.DB) }));

  app.post('/products', async (c) => {
    const p = await body(c, productInput);
    await checkProductRefs(c.env.DB, p, null);
    if (p.status === 'active' && !p.isBundle) return fail(c, 400, 'NO_FILES', 'Save as Draft first, upload the download files, then make it Active.');
    const id = newId('prd');
    await c.env.DB.batch([...productStatements(c.env.DB, id, p, true), audit(c.env.DB, c.get('admin'), 'product.created', 'product', id, { slug: p.slug })]);
    return ok(c, { id }, 201);
  });

  app.put('/products/:id', async (c) => {
    const id = c.req.param('id');
    const exists = await c.env.DB.prepare(`SELECT 1 FROM products WHERE id = ?`).bind(id).first();
    if (!exists) return fail(c, 404, 'NOT_FOUND', 'Product not found.');
    const p = await body(c, productInput);
    await checkProductRefs(c.env.DB, p, id);
    if (p.status === 'active' && !p.isBundle) {
      const f = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM product_files WHERE product_id = ? AND removed_at IS NULL`).bind(id).first<{ n: number }>();
      if (!f?.n) return fail(c, 400, 'NO_FILES', 'Upload at least one download file before making this product active.');
    }
    await c.env.DB.batch([...productStatements(c.env.DB, id, p, false), audit(c.env.DB, c.get('admin'), 'product.updated', 'product', id, { status: p.status })]);
    return ok(c, { id });
  });

  /** Upload a paid download file (zip / xmp / dng / cube / drx / pdf …) to the private PRODUCTS bucket. */
  app.post('/products/:id/files', async (c) => {
    const id = c.req.param('id');
    const product = await c.env.DB.prepare(`SELECT id FROM products WHERE id = ?`).bind(id).first();
    if (!product) return fail(c, 404, 'NOT_FOUND', 'Product not found.');
    const declared = Number(c.req.header('content-length') ?? 0);
    if (declared > MAX_PRODUCT_FILE_BYTES + 1024 * 1024) return fail(c, 413, 'TOO_LARGE', 'File is larger than 95 MB. Zip it smaller or split it into parts.');
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File) || file.size === 0) return fail(c, 400, 'VALIDATION', 'Choose a file.');
    if (file.size > MAX_PRODUCT_FILE_BYTES) return fail(c, 413, 'TOO_LARGE', 'File is larger than 95 MB. Zip it smaller or split it into parts.');
    if ((await storedBytes(c.env.DB)) + file.size > STORAGE_LIMIT_BYTES) return fail(c, 507, 'STORAGE_FULL', 'Storage limit (8 GB) reached. Remove old files first.');
    const fileId = newId('pf');
    const name = safeFileName(file.name);
    const key = `products/${id}/${fileId}/${name}`;
    await c.env.PRODUCTS.put(key, file, { httpMetadata: { contentType: 'application/octet-stream' } });
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(`INSERT INTO product_files (id, product_id, r2_key, file_name, size_bytes) VALUES (?, ?, ?, ?, ?)`).bind(fileId, id, key, name, file.size),
        audit(c.env.DB, c.get('admin'), 'product.file_added', 'product', id, { file: name, bytes: file.size }),
      ]);
    } catch (err) {
      await c.env.PRODUCTS.delete(key);
      throw err;
    }
    return ok(c, { id: fileId, fileName: name, sizeBytes: file.size }, 201);
  });

  app.delete('/products/:id/files/:fileId', async (c) => {
    const { id, fileId } = c.req.param();
    const row = await c.env.DB.prepare(`SELECT r2_key, file_name FROM product_files WHERE id = ? AND product_id = ? AND removed_at IS NULL`).bind(fileId, id).first<{ r2_key: string; file_name: string }>();
    if (!row) return fail(c, 404, 'NOT_FOUND', 'File not found.');
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE product_files SET removed_at = ? WHERE id = ?`).bind(now(), fileId),
      audit(c.env.DB, c.get('admin'), 'product.file_removed', 'product', id, { file: row.file_name }),
    ]);
    await c.env.PRODUCTS.delete(row.r2_key);
    return ok(c, { removed: true });
  });

  /** Upload a preview image (public, MEDIA bucket). */
  app.post('/products/:id/images', async (c) => {
    const id = c.req.param('id');
    const product = await c.env.DB.prepare(`SELECT id FROM products WHERE id = ?`).bind(id).first();
    if (!product) return fail(c, 404, 'NOT_FOUND', 'Product not found.');
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File) || file.size === 0) return fail(c, 400, 'VALIDATION', 'Choose an image.');
    if (file.size > MAX_IMAGE_BYTES) return fail(c, 413, 'TOO_LARGE', 'Image is larger than 5 MB. Export it smaller (e.g. 2000 px JPG).');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffImage(bytes);
    if (!type) return fail(c, 400, 'VALIDATION', 'Use a JPG, PNG or WebP image.');
    const mediaId = newId('pm');
    const key = `products/${id}/${mediaId}.${IMAGE_EXT[type]}`;
    await c.env.MEDIA.put(key, bytes, { httpMetadata: { contentType: type } });
    const max = await c.env.DB.prepare(`SELECT COALESCE(MAX(sort_order), -1) AS m FROM product_media WHERE product_id = ?`).bind(id).first<{ m: number }>();
    const alt = typeof form?.get('alt') === 'string' ? String(form.get('alt')).slice(0, 200) : '';
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO product_media (id, product_id, kind, url, alt, sort_order, r2_key, size_bytes) VALUES (?, ?, 'image', ?, ?, ?, ?, ?)`)
        .bind(mediaId, id, `/media/${key}`, alt, (max?.m ?? -1) + 1, key, bytes.byteLength),
      audit(c.env.DB, c.get('admin'), 'product.image_added', 'product', id, {}),
    ]);
    return ok(c, { id: mediaId, url: `/media/${key}` }, 201);
  });

  app.delete('/products/:id/images/:mediaId', async (c) => {
    const { id, mediaId } = c.req.param();
    const row = await c.env.DB.prepare(`SELECT r2_key, before_url FROM product_media WHERE id = ? AND product_id = ?`).bind(mediaId, id).first<{ r2_key: string | null; before_url: string | null }>();
    if (!row) return fail(c, 404, 'NOT_FOUND', 'Image not found.');
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM product_media WHERE id = ?`).bind(mediaId),
      audit(c.env.DB, c.get('admin'), 'product.image_removed', 'product', id, {}),
    ]);
    if (row.r2_key) await c.env.MEDIA.delete(row.r2_key);
    if (row.before_url?.startsWith('/media/')) await c.env.MEDIA.delete(row.before_url.slice('/media/'.length));
    return ok(c, { removed: true });
  });

  /** Make an image the first (cover) image. */
  app.post('/products/:id/images/:mediaId/cover', async (c) => {
    const { id, mediaId } = c.req.param();
    const res = await c.env.DB.prepare(`UPDATE product_media SET sort_order = (SELECT COALESCE(MIN(sort_order), 0) - 1 FROM product_media WHERE product_id = ?) WHERE id = ? AND product_id = ?`)
      .bind(id, mediaId, id)
      .run();
    if (res.meta.changes !== 1) return fail(c, 404, 'NOT_FOUND', 'Image not found.');
    return ok(c, { cover: mediaId });
  });

  /** Upload the real "before" (ungraded) version of a preview image — powers the before/after slider. */
  app.post('/products/:id/images/:mediaId/before', async (c) => {
    const { id, mediaId } = c.req.param();
    const row = await c.env.DB.prepare(`SELECT before_url, size_bytes FROM product_media WHERE id = ? AND product_id = ?`).bind(mediaId, id).first<{ before_url: string | null; size_bytes: number }>();
    if (!row) return fail(c, 404, 'NOT_FOUND', 'Image not found.');
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File) || file.size === 0) return fail(c, 400, 'VALIDATION', 'Choose an image.');
    if (file.size > MAX_IMAGE_BYTES) return fail(c, 413, 'TOO_LARGE', 'Image is larger than 5 MB. Export it smaller (e.g. 2000 px JPG).');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffImage(bytes);
    if (!type) return fail(c, 400, 'VALIDATION', 'Use a JPG, PNG or WebP image.');
    const key = `products/${id}/${newId('pmb')}.${IMAGE_EXT[type]}`;
    await c.env.MEDIA.put(key, bytes, { httpMetadata: { contentType: type } });
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE product_media SET before_url = ?, size_bytes = size_bytes + ? WHERE id = ?`).bind(`/media/${key}`, bytes.byteLength, mediaId),
      audit(c.env.DB, c.get('admin'), 'product.before_added', 'product', id, {}),
    ]);
    if (row.before_url?.startsWith('/media/')) await c.env.MEDIA.delete(row.before_url.slice('/media/'.length));
    return ok(c, { beforeUrl: `/media/${key}` }, 201);
  });

  app.delete('/products/:id/images/:mediaId/before', async (c) => {
    const { id, mediaId } = c.req.param();
    const row = await c.env.DB.prepare(`SELECT before_url FROM product_media WHERE id = ? AND product_id = ?`).bind(mediaId, id).first<{ before_url: string | null }>();
    if (!row?.before_url) return fail(c, 404, 'NOT_FOUND', 'No before image.');
    await c.env.DB.prepare(`UPDATE product_media SET before_url = NULL WHERE id = ?`).bind(mediaId).run();
    if (row.before_url.startsWith('/media/')) await c.env.MEDIA.delete(row.before_url.slice('/media/'.length));
    return ok(c, { removed: true });
  });

  // ── Settings ──
  app.get('/settings', async (c) => {
    const s = await getSettingsMap(c.env.DB);
    const [partners, rules] = await c.env.DB.batch([
      c.env.DB.prepare(`SELECT id, name, email FROM partners ORDER BY id`),
      c.env.DB.prepare(`SELECT id, name, owner_share_pct, effective_from FROM revenue_share_rules ORDER BY effective_from DESC`),
    ]);
    return ok(c, {
      kbzpay: { accountName: s.kbzpay_account_name ?? '', phone: s.kbzpay_phone ?? '', hasQr: !!s.kbzpay_qr_key },
      downloads: { linkDays: Number(s.download_link_days ?? 7), maxPerFile: Number(s.download_max_per_file ?? 10) },
      telegram: { chatLinked: !!s.telegram_chat_id },
      partners: partners?.results ?? [],
      revenueRules: (rules?.results ?? []).map((r) => {
        const x = r as Record<string, string | number>;
        return { id: x.id, name: x.name, ownerSharePct: x.owner_share_pct, effectiveFrom: x.effective_from };
      }),
    });
  });

  app.put('/settings', async (c) => {
    const s = await body(
      c,
      z.object({
        kbzpayAccountName: z.string().trim().max(100),
        kbzpayPhone: z.string().trim().regex(/^(\+?\d[\d -]{5,18})?$/, 'phone number looks wrong'),
        downloadLinkDays: z.number().int().min(1).max(90),
        downloadMaxPerFile: z.number().int().min(1).max(100),
      }),
    );
    const put = (k: string, v: string) =>
      c.env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(k, v, now());
    await c.env.DB.batch([
      put('kbzpay_account_name', s.kbzpayAccountName),
      put('kbzpay_phone', s.kbzpayPhone),
      put('download_link_days', String(s.downloadLinkDays)),
      put('download_max_per_file', String(s.downloadMaxPerFile)),
      audit(c.env.DB, c.get('admin'), 'settings.updated', 'settings', 'store', s),
    ]);
    return ok(c, { saved: true });
  });

  app.post('/settings/kbzpay-qr', async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File) || file.size === 0 || file.size > MAX_IMAGE_BYTES) return fail(c, 400, 'VALIDATION', 'Choose a QR image under 5 MB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffImage(bytes);
    if (!type) return fail(c, 400, 'VALIDATION', 'Use a JPG, PNG or WebP image.');
    const key = `kbzpay/qr-${Date.now()}.${IMAGE_EXT[type]}`;
    await c.env.MEDIA.put(key, bytes, { httpMetadata: { contentType: type } });
    const old = await c.env.DB.prepare(`SELECT value FROM settings WHERE key = 'kbzpay_qr_key'`).first<{ value: string }>();
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('kbzpay_qr_key', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(key, now()),
      audit(c.env.DB, c.get('admin'), 'settings.kbzpay_qr', 'settings', 'store', {}),
    ]);
    if (old?.value && old.value !== key) await c.env.MEDIA.delete(old.value);
    return ok(c, { saved: true });
  });

  app.put('/partners/:id', async (c) => {
    const id = c.req.param('id');
    const p = await body(c, z.object({ name: z.string().trim().min(1).max(80), email: z.union([z.string().trim().toLowerCase().email().max(254), z.literal('')]) }));
    const res = await c.env.DB.prepare(`UPDATE partners SET name = ?, email = ? WHERE id = ?`).bind(p.name, p.email || null, id).run();
    if (res.meta.changes !== 1) return fail(c, 404, 'NOT_FOUND', 'Partner not found.');
    await audit(c.env.DB, c.get('admin'), 'partner.updated', 'partner', id, p).run();
    return ok(c, { saved: true });
  });

  /** A new revenue split, from a date onward. Past orders keep the rule they were sold under. Owner only. */
  app.post('/revenue-rules', async (c) => {
    requireRole(c, ['owner']);
    const r = await body(c, z.object({ ownerSharePct: z.number().int().min(0).max(100), effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().trim().max(80).default('') }));
    const from = yangonRange(r.effectiveFrom, r.effectiveFrom).fromIso;
    if (from < yangonRange(yangonToday(), yangonToday()).fromIso) return fail(c, 400, 'VALIDATION', 'Start date must be today or later (past sales keep their split).');
    const id = newId('rule');
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO revenue_share_rules (id, name, owner_share_pct, effective_from) VALUES (?, ?, ?, ?)`).bind(id, r.name || `Owner keeps ${r.ownerSharePct}%`, r.ownerSharePct, from),
      audit(c.env.DB, c.get('admin'), 'revenue_rule.created', 'revenue_rule', id, r),
    ]);
    return ok(c, { id }, 201);
  });

  // ── Admins (owner only) ──
  const adminInput = z.object({
    email: z.string().trim().toLowerCase().email().max(254),
    name: z.string().trim().min(1).max(80),
    role: z.enum(['owner', 'partner', 'viewer']),
    partnerId: z.string().max(64).nullable().default(null),
    isActive: z.boolean().default(true),
  });

  app.get('/admins', async (c) => {
    const { results } = await c.env.DB.prepare(`SELECT id, email, name, role, partner_id, telegram_user_id, is_active FROM admin_users ORDER BY created_at`).all<Record<string, string | number | null>>();
    return ok(c, {
      admins: results.map((r) => ({
        id: r.id,
        email: String(r.email).endsWith('@telegram.invalid') ? '' : r.email,
        name: r.name,
        role: r.role,
        partnerId: r.partner_id,
        telegram: r.telegram_user_id !== null,
        isActive: r.is_active === 1,
      })),
    });
  });

  app.post('/admins', async (c) => {
    requireRole(c, ['owner']);
    const a = await body(c, adminInput);
    const id = newId('adm');
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(`INSERT INTO admin_users (id, email, name, role, partner_id, is_active) VALUES (?, ?, ?, ?, ?, ?)`).bind(id, a.email, a.name, a.role, a.partnerId, a.isActive ? 1 : 0),
        audit(c.env.DB, c.get('admin'), 'admin.created', 'admin', id, { email: a.email, role: a.role }),
      ]);
    } catch (err) {
      if (String(err).includes('UNIQUE')) return fail(c, 409, 'EMAIL_TAKEN', 'This email is already an admin.');
      throw err;
    }
    return ok(c, { id }, 201);
  });

  app.put('/admins/:id', async (c) => {
    requireRole(c, ['owner']);
    const id = c.req.param('id');
    const a = await body(c, adminInput);
    const me = c.get('admin');
    if (id === me.id && (a.role !== 'owner' || !a.isActive)) return fail(c, 400, 'VALIDATION', 'You cannot remove your own owner access.');
    try {
      const res = await c.env.DB.prepare(`UPDATE admin_users SET email = ?, name = ?, role = ?, partner_id = ?, is_active = ? WHERE id = ?`)
        .bind(a.email, a.name, a.role, a.partnerId, a.isActive ? 1 : 0, id)
        .run();
      if (res.meta.changes !== 1) return fail(c, 404, 'NOT_FOUND', 'Admin not found.');
    } catch (err) {
      if (String(err).includes('UNIQUE')) return fail(c, 409, 'EMAIL_TAKEN', 'This email is already an admin.');
      throw err;
    }
    await audit(c.env.DB, me, 'admin.updated', 'admin', id, { email: a.email, role: a.role, active: a.isActive }).run();
    return ok(c, { saved: true });
  });

  // ── Reports & expenses ──
  const range = (c: C) => {
    const today = yangonToday();
    const from = c.req.query('from') || `${today.slice(0, 8)}01`;
    const to = c.req.query('to') || today;
    try {
      yangonRange(from, to);
    } catch {
      throw new ApiError(400, 'VALIDATION', 'Choose a valid date range.');
    }
    return { from, to, samples: c.req.query('samples') === '1' };
  };

  app.get('/reports', async (c) => {
    const r = range(c);
    return ok(c, { report: await buildReport(c.env.DB, r.from, r.to, r.samples) });
  });

  app.get('/reports/orders.csv', async (c) => {
    const r = range(c);
    const csv = await ordersCsv(c.env.DB, r.from, r.to, r.samples);
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="orders_${r.from}_${r.to}.csv"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.post('/expenses', async (c) => {
    const e = await body(
      c,
      z.object({
        spentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        description: z.string().trim().min(1).max(200),
        amountMmk: z.number().int().min(1).max(1_000_000_000),
        paidByPartnerId: z.string().min(1).max(64),
        split: z.enum(['equal', 'payer_only']),
      }),
    );
    const id = newId('exp');
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(`INSERT INTO expenses (id, spent_on, description, amount_mmk, paid_by_partner_id, split) VALUES (?, ?, ?, ?, ?, ?)`).bind(id, e.spentOn, e.description, e.amountMmk, e.paidByPartnerId, e.split),
        audit(c.env.DB, c.get('admin'), 'expense.created', 'expense', id, e),
      ]);
    } catch (err) {
      if (String(err).includes('FOREIGN KEY')) return fail(c, 400, 'VALIDATION', 'Unknown partner.');
      throw err;
    }
    return ok(c, { id }, 201);
  });

  app.delete('/expenses/:id', async (c) => {
    const id = c.req.param('id');
    const res = await c.env.DB.prepare(`DELETE FROM expenses WHERE id = ?`).bind(id).run();
    if (res.meta.changes !== 1) return fail(c, 404, 'NOT_FOUND', 'Expense not found.');
    await audit(c.env.DB, c.get('admin'), 'expense.deleted', 'expense', id).run();
    return ok(c, { removed: true });
  });

  app.notFound((c) => fail(c, 404, 'NOT_FOUND', 'Not found.'));
  app.onError((err, c) => {
    if (err instanceof ApiError) return fail(c, err.status, err.code, err.message);
    console.error('admin error', err);
    return fail(c, 500, 'INTERNAL', 'Something went wrong. Please try again.');
  });
  return app;
}
