// End-to-end tests of the Worker API against a real (in-memory) D1 database.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import worker from '../src/worker/index';
import { createOrder, getPublicOrder, maskEmail } from '../src/worker/services/orders';
import { revenueStatements } from '../src/worker/services/revenue';
import type { Product } from '../src/shared/types';
import { createTestEnv } from './helpers/env';
import type { TestEnv } from './helpers/env';

let t: TestEnv;
beforeAll(async () => {
  t = await createTestEnv({ seed: true });
});
afterAll(async () => {
  await t?.dispose();
});

const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
async function call(path: string, init?: RequestInit) {
  const res = await worker.fetch!(new Request(`http://localhost${path}`, init) as Parameters<NonNullable<typeof worker.fetch>>[0], t.env, ctx);
  return { status: res.status, headers: res.headers, body: (await res.json()) as { ok: boolean; data?: any; error?: { code: string } } };
}
const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const baseOrder = {
  customerName: 'Aung Aung',
  customerEmail: 'aung@example.com',
  lang: 'en' as const,
  slipKey: null,
  isSample: true,
};

describe('catalogue API', () => {
  it('reports health', async () => {
    const r = await call('/api/health');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, data: { status: 'ok', env: 'development' } });
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('lists the 8 sample products with both languages', async () => {
    const r = await call('/api/products');
    const products = r.body.data.products as Product[];
    expect(products).toHaveLength(8);
    const dusk = products.find((p) => p.slug === 'yangon-dusk')!;
    expect(dusk.name).toEqual({ en: 'Yangon Dusk', my: 'ရန်ကုန် ညနေခင်း' });
    expect(dusk.priceMmk).toBe(25000);
    expect(dusk.salePriceMmk).toBe(19000);
    expect(dusk.images).toEqual([]); // sample products have no fake images any more
    expect(dusk.beforeImages).toEqual([]);
    expect(dusk.includes[0]).toEqual({ en: '12 Lightroom presets (.xmp)', my: 'Lightroom preset ၁၂ ခု (.xmp)' });
    expect(dusk.isSample).toBe(true);
    // products without a sale price must not get one
    expect(products.find((p) => p.slug === 'monsoon-greens')!.salePriceMmk).toBeUndefined();
  });

  it('hides products that are not active', async () => {
    await t.env.DB.prepare(`UPDATE products SET status = 'draft' WHERE id = 'p_dr_night'`).run();
    const r = await call('/api/products');
    expect((r.body.data.products as Product[]).some((p) => p.id === 'p_dr_night')).toBe(false);
    expect((await call('/api/products/night-city-powergrades')).status).toBe(404);
    await t.env.DB.prepare(`UPDATE products SET status = 'active' WHERE id = 'p_dr_night'`).run();
  });

  it('returns a single product by slug', async () => {
    const r = await call('/api/products/celluloid-35');
    expect(r.body.data.product.id).toBe('p_dr_celluloid');
  });

  it('returns JSON 404 for unknown API paths', async () => {
    const r = await call('/api/nope');
    expect(r.status).toBe(404);
    expect(r.body.error?.code).toBe('NOT_FOUND');
  });
});

describe('server-side pricing (POST /api/cart/quote)', () => {
  it('uses database prices, applies sale prices, ignores duplicates', async () => {
    const r = await call('/api/cart/quote', json({ productIds: ['p_lr_dusk', 'p_dr_tealorange', 'p_lr_dusk'] }));
    expect(r.status).toBe(200);
    expect(r.body.data.totals).toEqual({ subtotalMmk: 55000, discountMmk: 6000, totalMmk: 49000, itemCount: 2 });
  });

  it('ignores any price the browser sends', async () => {
    const r = await call('/api/cart/quote', json({ productIds: ['p_lr_dusk'], totalMmk: 1, prices: { p_lr_dusk: 1 } }));
    expect(r.body.data.totals.totalMmk).toBe(19000);
  });

  it('rejects unknown products and bad bodies', async () => {
    expect((await call('/api/cart/quote', json({ productIds: ['p_fake'] }))).body.error?.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await call('/api/cart/quote', json({ productIds: [] }))).status).toBe(400);
    expect((await call('/api/cart/quote', { method: 'POST', body: 'not json' })).status).toBe(400);
    expect((await call('/api/cart/quote', json({ productIds: "1' OR '1'='1" }))).status).toBe(400);
  });

  it('is not fooled by SQL in product IDs', async () => {
    const r = await call('/api/cart/quote', json({ productIds: ["p_lr_dusk' OR '1'='1"] }));
    expect(r.body.error?.code).toBe('PRODUCT_UNAVAILABLE');
  });
});

describe('orders', () => {
  it('creates an order with snapshots, payment, outbox rows and audit log in one go', async () => {
    const created = await createOrder(t.env.DB, { ...baseOrder, productIds: ['p_lr_dusk', 'p_dr_celluloid'], txnRef: 'TXN-0001' });
    expect(created.publicNo).toMatch(/^PS-\d{6}$/);
    expect(created.id).toMatch(/^ord_[0-9a-z]{26}$/);
    expect(created.totalMmk).toBe(19000 + 32000);

    const db = t.env.DB;
    const order = await db.prepare(`SELECT * FROM orders WHERE id = ?`).bind(created.id).first<Record<string, unknown>>();
    expect(order).toMatchObject({ subtotal_mmk: 51000, discount_mmk: 0, total_mmk: 51000, payment_status: 'pending_verification', is_sample: 1 });
    const items = await db.prepare(`SELECT * FROM order_items WHERE order_id = ? ORDER BY list_price_mmk`).bind(created.id).all();
    expect(items.results).toHaveLength(2);
    expect(items.results[0]).toMatchObject({ product_name: 'Yangon Dusk', owner_partner_id: 'partner_lightroom', list_price_mmk: 25000, unit_price_mmk: 19000, net_mmk: 19000, revenue_share_rule_id: 'rule_default' });
    const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE order_id = ?`).bind(created.id).first<{ n: number }>())!.n;
    expect(await count('payments')).toBe(1);
    expect(await count('email_outbox')).toBe(1);
    expect(await count('telegram_outbox')).toBe(1);
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id = ?`).bind(created.id).first<{ n: number }>())!.n).toBe(1);
  });

  it('keeps the purchase price even if the product price changes later', async () => {
    const created = await createOrder(t.env.DB, { ...baseOrder, productIds: ['p_lr_monsoon'], txnRef: 'TXN-PRICE' });
    await t.env.DB.prepare(`UPDATE products SET price_mmk = 99000 WHERE id = 'p_lr_monsoon'`).run();
    const pub = await getPublicOrder(t.env.DB, created.id);
    expect(pub!.items[0]!.priceMmk).toBe(20000);
    await t.env.DB.prepare(`UPDATE products SET price_mmk = 20000 WHERE id = 'p_lr_monsoon'`).run();
  });

  it('gives consecutive order numbers', async () => {
    const a = await createOrder(t.env.DB, { ...baseOrder, productIds: ['p_lr_golden'], txnRef: 'TXN-SEQ-1' });
    const b = await createOrder(t.env.DB, { ...baseOrder, productIds: ['p_lr_golden'], txnRef: 'TXN-SEQ-2' });
    expect(Number(b.publicNo.slice(3))).toBe(Number(a.publicNo.slice(3)) + 1);
  });

  it('refuses to reuse a KBZPay transaction ID (any letter case) and writes nothing', async () => {
    const before = (await t.env.DB.prepare(`SELECT COUNT(*) AS n FROM orders`).first<{ n: number }>())!.n;
    await expect(createOrder(t.env.DB, { ...baseOrder, productIds: ['p_lr_golden'], txnRef: 'txn-0001' })).rejects.toMatchObject({ code: 'TXN_REF_USED' });
    const after = (await t.env.DB.prepare(`SELECT COUNT(*) AS n FROM orders`).first<{ n: number }>())!.n;
    expect(after).toBe(before);
  });

  it('accepts only one of two simultaneous orders with the same transaction ID', async () => {
    const results = await Promise.allSettled([
      createOrder(t.env.DB, { ...baseOrder, productIds: ['p_lr_golden'], txnRef: 'TXN-RACE' }),
      createOrder(t.env.DB, { ...baseOrder, productIds: ['p_lr_monsoon'], txnRef: 'TXN-RACE' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected?.reason).toMatchObject({ code: 'TXN_REF_USED' });
    const n = (await t.env.DB.prepare(`SELECT COUNT(*) AS n FROM payments WHERE txn_ref = 'TXN-RACE'`).first<{ n: number }>())!.n;
    expect(n).toBe(1);
  });

  it('refuses unavailable products', async () => {
    await expect(createOrder(t.env.DB, { ...baseOrder, productIds: ['p_missing'], txnRef: 'TXN-MISSING' })).rejects.toMatchObject({ code: 'PRODUCT_UNAVAILABLE' });
  });

  it('shows a public status with a masked email and no internal IDs', async () => {
    const created = await createOrder(t.env.DB, { ...baseOrder, productIds: ['p_dr_bundle'], txnRef: 'TXN-STATUS' });
    const r = await call(`/api/orders/${created.id}`);
    expect(r.status).toBe(200);
    expect(r.body.data.order).toMatchObject({ publicNo: created.publicNo, paymentStatus: 'pending_verification', emailMasked: 'au•••@example.com', totalMmk: 65000 });
    expect(JSON.stringify(r.body)).not.toContain('aung@example.com');
    expect(JSON.stringify(r.body)).not.toContain('TXN-STATUS');
  });

  it('returns 404 for unknown or malformed order IDs', async () => {
    expect((await call('/api/orders/ord_00000000000000000000000000')).status).toBe(404);
    expect((await call("/api/orders/1' OR 1=1")).status).toBe(404);
  });

  it('masks emails', () => {
    expect(maskEmail('a@b.com')).toBe('a•••@b.com');
    expect(maskEmail('aung.aung@gmail.com')).toBe('au•••@gmail.com');
  });
});

describe('revenue records (used when a payment is approved in Phase 5)', () => {
  it('writes one record per partner share and is safe to run twice', async () => {
    const db = t.env.DB;
    await db.prepare(`INSERT INTO revenue_share_rules (id, name, owner_share_pct, effective_from) VALUES ('rule_7030', '70/30', 70, '2026-06-01T00:00:00.000Z')`).run();
    const created = await createOrder(db, { ...baseOrder, productIds: ['p_lr_dusk', 'p_dr_tealorange'], txnRef: 'TXN-REV', now: new Date('2026-07-01T00:00:00Z') });

    await db.batch(await revenueStatements(db, created.id));
    await db.batch(await revenueStatements(db, created.id)); // duplicate approval tap

    const { results } = await db
      .prepare(`SELECT partner_id, SUM(amount_mmk) AS total, COUNT(*) AS n FROM revenue_records WHERE order_id = ? GROUP BY partner_id ORDER BY partner_id`)
      .bind(created.id)
      .all<{ partner_id: string; total: number; n: number }>();
    // Dusk 19,000 (LR owner 70% = 13,300; Resolve 5,700) + Teal 30,000 (Resolve 21,000; LR 9,000)
    expect(results).toEqual([
      { partner_id: 'partner_lightroom', total: 13300 + 9000, n: 2 },
      { partner_id: 'partner_resolve', total: 5700 + 21000, n: 2 },
    ]);
    // Older orders keep the rule they were bought under.
    const old = await db.prepare(`SELECT DISTINCT revenue_share_rule_id AS r FROM order_items oi JOIN payments p ON p.order_id = oi.order_id WHERE p.txn_ref = 'TXN-0001'`).first<{ r: string }>();
    expect(old!.r).toBe('rule_default');
  });
});

describe('database rules', () => {
  it('rejects impossible money values', async () => {
    const db = t.env.DB;
    await expect(db.prepare(`UPDATE products SET sale_price_mmk = 999999 WHERE id = 'p_lr_dusk'`).run()).rejects.toThrow();
    await expect(db.prepare(`UPDATE products SET price_mmk = -1 WHERE id = 'p_lr_dusk'`).run()).rejects.toThrow();
    await expect(
      db.prepare(`INSERT INTO orders (id, public_no, customer_name, customer_email, subtotal_mmk, discount_mmk, total_mmk) VALUES ('x', 'PS-X', 'n', 'e', 100, 10, 100)`).run(),
    ).rejects.toThrow();
  });
});
