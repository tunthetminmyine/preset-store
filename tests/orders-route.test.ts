// POST /api/orders end to end: real local D1 + R2, fake Turnstile (so tests never call Cloudflare).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHandler } from '../src/worker/index';
import type { TurnstileResult } from '../src/worker/lib/turnstile';
import { sniffImage } from '../src/worker/lib/security';
import { createTestEnv } from './helpers/env';
import type { TestEnv } from './helpers/env';

let t: TestEnv;
let turnstile: TurnstileResult = { success: true, hostname: 'example.com', errorCodes: [] };
const handler = createHandler({ verifyTurnstile: async () => turnstile });
const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

beforeAll(async () => {
  t = await createTestEnv({ seed: true });
});
afterAll(async () => {
  await t?.dispose();
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(200).fill(1)]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(200).fill(2)]);
const PDF = new TextEncoder().encode('%PDF-1.7 not an image'.padEnd(200, ' '));

let ipCounter = 0;
function orderForm(over: Partial<Record<string, string>> = {}, slip: Uint8Array | null = JPEG, slipName = 'slip.jpg', slipType = 'image/jpeg') {
  const f = new FormData();
  const fields: Record<string, string> = {
    name: 'Aung Aung',
    email: 'Aung@Example.com',
    emailConfirm: 'aung@example.com',
    txnRef: `TXN${Date.now()}${Math.floor(Math.random() * 1e6)}`,
    lang: 'my',
    agree: 'true',
    'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX',
    ...over,
  };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) f.append(k, v);
  f.append('productIds', 'p_lr_dusk');
  f.append('productIds', 'p_dr_tealorange');
  if (slip) f.append('slip', new File([slip], slipName, { type: slipType }));
  return f;
}

async function post(form: FormData, env: Env = t.env, ip = `10.0.0.${++ipCounter}`) {
  const req = new Request('http://localhost/api/orders', { method: 'POST', body: form, headers: { 'cf-connecting-ip': ip } });
  const res = await handler.fetch!(req as Parameters<NonNullable<typeof handler.fetch>>[0], env, ctx);
  return { status: res.status, body: (await res.json()) as { ok: boolean; data?: any; error?: { code: string; fields?: Record<string, string> } } };
}

async function slipCount() {
  return (await t.env.SLIPS.list()).objects.length;
}

describe('sniffImage', () => {
  it('recognises real image bytes and rejects others', () => {
    expect(sniffImage(JPEG)).toBe('image/jpeg');
    expect(sniffImage(PNG)).toBe('image/png');
    expect(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImage(PDF)).toBeNull();
    expect(sniffImage(new Uint8Array([]))).toBeNull();
  });
});

describe('POST /api/orders', () => {
  it('creates the order, stores the slip privately and returns the order number', async () => {
    const before = await slipCount();
    const r = await post(orderForm({}, PNG, 'pay.png', 'image/png'));
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ publicNo: expect.stringMatching(/^PS-\d{6}$/), totalMmk: 49000 });

    const pay = await t.env.DB.prepare(`SELECT p.slip_key, p.slip_bytes, p.slip_type, o.customer_email, o.lang FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.id = ?`)
      .bind(r.body.data.id)
      .first<{ slip_key: string; slip_bytes: number; slip_type: string; customer_email: string; lang: string }>();
    expect(pay).toMatchObject({ slip_bytes: PNG.byteLength, slip_type: 'image/png', customer_email: 'aung@example.com', lang: 'my' });
    expect(pay!.slip_key).toMatch(/^slips\/\d{4}-\d{2}\/slp_[0-9a-z]{26}\.png$/);
    const obj = await t.env.SLIPS.get(pay!.slip_key);
    expect(obj?.httpMetadata?.contentType).toBe('image/png');
    expect(new Uint8Array(await obj!.arrayBuffer())).toEqual(PNG);
    expect(await slipCount()).toBe(before + 1);
  });

  it('refuses when the Turnstile check fails, storing nothing', async () => {
    const before = await slipCount();
    turnstile = { success: false, errorCodes: ['invalid-input-response'] };
    const r = await post(orderForm());
    turnstile = { success: true, hostname: 'example.com', errorCodes: [] };
    expect(r.status).toBe(400);
    expect(r.body.error?.code).toBe('TURNSTILE_FAILED');
    expect(await slipCount()).toBe(before);
  });

  it('in production also requires the token to come from our own hostname', async () => {
    const prodEnv = { ...t.env, APP_ENV: 'production' } as Env;
    expect((await post(orderForm(), prodEnv)).body.error?.code).toBe('TURNSTILE_FAILED'); // example.com ≠ preset.taggerth.com
    turnstile = { success: true, hostname: 'preset.taggerth.com', errorCodes: [] };
    expect((await post(orderForm(), prodEnv)).status).toBe(201);
    turnstile = { success: true, hostname: 'example.com', errorCodes: [] };
  });

  it('rejects a non-image disguised with a .jpg name and image/jpeg type', async () => {
    const r = await post(orderForm({}, PDF, 'slip.jpg', 'image/jpeg'));
    expect(r.status).toBe(400);
    expect(r.body.error?.code).toBe('SLIP_INVALID');
  });

  it('rejects screenshots over 5 MB', async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 10);
    big.set([0xff, 0xd8, 0xff]);
    const r = await post(orderForm({}, big));
    expect(r.status).toBe(413);
    expect(r.body.error?.code).toBe('SLIP_TOO_LARGE');
  });

  it('reports form problems by field', async () => {
    const r = await post(orderForm({ name: ' ', emailConfirm: 'other@example.com', agree: 'false' }));
    expect(r.status).toBe(400);
    expect(r.body.error?.code).toBe('VALIDATION');
    expect(r.body.error?.fields).toMatchObject({ name: 'name', emailConfirm: 'emailMatch', agree: 'agree' });
    expect((await post(orderForm({}, null))).body.error?.fields).toMatchObject({ slip: 'slipMissing' });
  });

  it('refuses a reused transaction ID without uploading anything', async () => {
    const first = await post(orderForm({ txnRef: 'KBZ-REUSE-1' }));
    expect(first.status).toBe(201);
    const before = await slipCount();
    const again = await post(orderForm({ txnRef: 'kbz-reuse-1' }));
    expect(again.status).toBe(409);
    expect(again.body.error?.code).toBe('TXN_REF_USED');
    expect(await slipCount()).toBe(before);
  });

  it('removes the uploaded slip again if the order cannot be created', async () => {
    const before = await slipCount();
    const f = orderForm();
    f.set('productIds', 'p_does_not_exist');
    const r = await post(f);
    expect(r.body.error?.code).toBe('PRODUCT_UNAVAILABLE');
    expect(await slipCount()).toBe(before);
  });

  it('rate-limits to 5 attempts per 15 minutes per IP (failed attempts count too)', async () => {
    const ip = '203.0.113.9';
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await post(orderForm({ name: '' }), t.env, ip)).status);
    expect(codes).toEqual([400, 400, 400, 400, 400, 429]);
    // other IPs are unaffected
    expect((await post(orderForm(), t.env, '203.0.113.10')).status).toBe(201);
  });

  it('pauses orders when stored files approach the free 10 GB', async () => {
    const db = t.env.DB;
    await db.prepare(`INSERT INTO product_files (id, product_id, r2_key, file_name, size_bytes) VALUES ('big', 'p_lr_dusk', 'x/big.zip', 'big.zip', ?)`).bind(8 * 1024 ** 3).run();
    const r = await post(orderForm());
    expect(r.status).toBe(503);
    expect(r.body.error?.code).toBe('STORAGE_FULL');
    await db.prepare(`DELETE FROM product_files WHERE id = 'big'`).run();
  });

  it('never trusts prices from the browser', async () => {
    const f = orderForm();
    f.append('totalMmk', '1');
    f.append('priceMmk', '1');
    const r = await post(f);
    expect(r.body.data.totalMmk).toBe(49000);
  });
});

describe('public settings & KBZPay QR', () => {
  it('returns KBZPay details and the Turnstile site key', async () => {
    const res = await handler.fetch!(new Request('http://localhost/api/settings/public') as any, t.env, ctx);
    const body = (await res.json()) as any;
    expect(body.data).toMatchObject({ kbzpay: { accountName: 'Sample Account (preview)', hasQr: false }, turnstileSiteKey: '1x00000000000000000000AA', maxSlipBytes: 5 * 1024 * 1024 });
    expect(JSON.stringify(body)).not.toContain('SECRET');
  });

  it('serves the QR image once one is configured', async () => {
    const get = () => handler.fetch!(new Request('http://localhost/api/kbzpay-qr') as any, t.env, ctx);
    expect((await get()).status).toBe(404);
    await t.env.MEDIA.put('settings/kbzpay-qr.png', PNG, { httpMetadata: { contentType: 'image/png' } });
    await t.env.DB.prepare(`UPDATE settings SET value = 'settings/kbzpay-qr.png' WHERE key = 'kbzpay_qr_key'`).run();
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
  });
});
