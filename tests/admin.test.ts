// Phase 7: admin dashboard API — login check, roles, orders, products/files, settings, reports.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHandler } from '../src/worker/index';
import { clearAccessKeyCache, verifyAccessJwt } from '../src/worker/lib/access';
import { safeFileName } from '../src/worker/routes/admin';
import { buildReport, toCsv, yangonRange } from '../src/worker/services/admin-reports';
import { createOrder } from '../src/worker/services/orders';
import { claimMailJobs } from '../src/worker/services/mail';
import { resolveDownloadToken } from '../src/worker/services/downloads';
import { createTestEnv } from './helpers/env';
import type { TestEnv } from './helpers/env';

let t: TestEnv;
let env: Env;
const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

// ── A fake Cloudflare Access: our own RSA key + JWKS endpoint ──
const TEAM = 'taggerth.cloudflareaccess.com';
const AUD = 'aud-tag-123';
let keyPair: CryptoKeyPair;
let jwks: { keys: JsonWebKey[] };
const accessFetch = async () => new Response(JSON.stringify(jwks), { headers: { 'content-type': 'application/json' } });
const handler = createHandler({ verifyTurnstile: async () => ({ success: true, errorCodes: [] }), accessFetch });

const b64url = (data: Uint8Array | string) =>
  Buffer.from(typeof data === 'string' ? new TextEncoder().encode(data) : data).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
async function jwt(claims: Record<string, unknown>, kid = 'k1') {
  const h = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const p = b64url(JSON.stringify(claims));
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(`${h}.${p}`)));
  return `${h}.${p}.${b64url(sig)}`;
}
const goodClaims = (email = 'hello@taggerth.com') => ({ aud: [AUD], iss: `https://${TEAM}`, email, exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000) });

// ── Request helpers (development mode: DEV_ADMIN_EMAIL acts as the signed-in admin) ──
function send(req: Request, e: Env = env) {
  return handler.fetch!(req as Parameters<NonNullable<typeof handler.fetch>>[0], e, ctx);
}
function api(path: string, init: { method?: string; json?: unknown; form?: FormData; csrf?: boolean; as?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...init.headers };
  if (init.csrf !== false && init.method && init.method !== 'GET') headers['x-preset-admin'] = '1';
  let body: BodyInit | undefined;
  if (init.json !== undefined) {
    body = JSON.stringify(init.json);
    headers['content-type'] = 'application/json';
  } else if (init.form) body = init.form;
  const e = init.as ? ({ ...env, DEV_ADMIN_EMAIL: init.as } as Env) : env;
  return send(new Request(`http://localhost/api/admin${path}`, { method: init.method ?? 'GET', headers, body }), e);
}
async function json<T = Record<string, unknown>>(res: Response) {
  return (await res.json()) as { ok: boolean; data: T; error?: { code: string; message: string } };
}

let n = 0;
const order = (productIds = ['p_lr_golden'], email?: string) =>
  createOrder(env.DB, { productIds, customerName: 'Ko Aung', customerEmail: email ?? `buyer${++n}@example.com`, lang: 'en', txnRef: `ADM-${Date.now()}-${++n}`, slipKey: null, isSample: false });

beforeAll(async () => {
  t = await createTestEnv({ seed: true });
  env = { ...t.env, APP_ENV: 'development', DEV_ADMIN_EMAIL: 'hello@taggerth.com', SITE_URL: 'https://shop.test' } as Env;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO admin_users (id, email, name, role, partner_id) VALUES ('adm_partner', 'friend@example.com', 'Friend', 'partner', 'partner_lightroom')`),
    env.DB.prepare(`INSERT INTO admin_users (id, email, name, role) VALUES ('adm_viewer', 'viewer@example.com', 'Viewer', 'viewer')`),
  ]);
  keyPair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pub = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  jwks = { keys: [{ ...pub, kid: 'k1' } as unknown as JsonWebKey] };
});
afterAll(async () => {
  await t?.dispose();
});

describe('login check', () => {
  it('development: the DEV_ADMIN_EMAIL owner is signed in', async () => {
    const r = await json<{ admin: { role: string; email: string } }>(await api('/me'));
    expect(r.data.admin).toMatchObject({ role: 'owner', email: 'hello@taggerth.com' });
  });

  it('also answers under /admin/api (one Access rule covers dashboard + API)', async () => {
    const r = await send(new Request('http://localhost/admin/api/me'));
    expect(r.status).toBe(200);
    const o = await order();
    const post = await send(new Request(`http://localhost/admin/api/orders/${o.id}/reject`, { method: 'POST', headers: { 'x-preset-admin': '1', 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'oth' }) }));
    expect(post.status).toBe(200);
    const prod = { ...env, APP_ENV: 'production', ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD } as Env;
    expect((await send(new Request('http://localhost/admin/api/me'), prod)).status).toBe(401);
  });

  it('refuses emails that are not in admin_users', async () => {
    const res = await api('/me', { as: 'stranger@example.com' });
    expect(res.status).toBe(403);
    expect((await json(res)).error?.code).toBe('NOT_AN_ADMIN');
  });

  it('production without Access configured: 503 (never open by default)', async () => {
    const res = await send(new Request('http://localhost/api/admin/me'), { ...env, APP_ENV: 'production', ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '' } as Env);
    expect(res.status).toBe(503);
  });

  it('production: needs a valid Access JWT', async () => {
    clearAccessKeyCache();
    const prod = { ...env, APP_ENV: 'production', ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD } as Env;
    const call = (token?: string) =>
      send(new Request('http://localhost/api/admin/me', { headers: token ? { 'cf-access-jwt-assertion': token } : {} }), prod);
    expect((await call()).status).toBe(401);
    const good = await call(await jwt(goodClaims('Hello@Taggerth.com')));
    expect(good.status).toBe(200);
    expect((await call(await jwt({ ...goodClaims(), aud: ['other'] }))).status).toBe(401);
    expect((await call(await jwt({ ...goodClaims(), exp: Math.floor(Date.now() / 1000) - 5 }))).status).toBe(401);
    expect((await call(await jwt({ ...goodClaims(), iss: 'https://evil.cloudflareaccess.com' }))).status).toBe(401);
    expect((await call(await jwt(goodClaims(), 'unknown-kid'))).status).toBe(401);
    // Tampered payload → bad signature
    const tok = await jwt(goodClaims('friend@example.com'));
    const [h, , s] = tok.split('.');
    expect((await call(`${h}.${b64url(JSON.stringify(goodClaims('hello@taggerth.com')))}.${s}`)).status).toBe(401);
    // A valid JWT for someone not in admin_users
    expect((await call(await jwt(goodClaims('random@gmail.com')))).status).toBe(403);
  });

  it('verifyAccessJwt rejects non-RS256 tokens', async () => {
    const none = `${b64url(JSON.stringify({ alg: 'none' }))}.${b64url(JSON.stringify(goodClaims()))}.`;
    expect(await verifyAccessJwt(none, { teamDomain: TEAM, aud: AUD, fetcher: accessFetch })).toBeNull();
  });

  it('changes need the X-Preset-Admin header, and viewers cannot change anything', async () => {
    const o = await order();
    expect((await api(`/orders/${o.id}/approve`, { method: 'POST', csrf: false })).status).toBe(403);
    expect((await api(`/orders/${o.id}/approve`, { method: 'POST', as: 'viewer@example.com' })).status).toBe(403);
    expect((await api(`/orders/${o.id}`, { as: 'viewer@example.com' })).status).toBe(200);
  });
});

describe('orders', () => {
  it('lists, searches and filters', async () => {
    const o = await order(['p_lr_dusk'], 'search-me@example.com');
    const all = await json<{ orders: { publicNo: string }[]; total: number }>(await api('/orders'));
    expect(all.data.total).toBeGreaterThan(0);
    const found = await json<{ orders: { publicNo: string; items: string }[] }>(await api('/orders?q=search-me'));
    expect(found.data.orders.map((x) => x.publicNo)).toEqual([o.publicNo]);
    expect(found.data.orders[0]!.items).toContain('Yangon Dusk');
    const pending = await json<{ orders: { paymentStatus: string }[] }>(await api('/orders?status=pending_verification'));
    expect(pending.data.orders.every((x) => x.paymentStatus === 'pending_verification')).toBe(true);
    // LIKE wildcards are escaped
    expect((await json<{ total: number }>(await api('/orders?q=%25%25'))).data.total).toBe(0);
  });

  it('approves from the dashboard (once), queues the email and records revenue', async () => {
    const o = await order(['p_lr_golden', 'p_dr_tealorange']);
    const first = await api(`/orders/${o.id}/approve`, { method: 'POST', as: 'friend@example.com' });
    expect(first.status).toBe(200);
    const again = await api(`/orders/${o.id}/approve`, { method: 'POST' });
    expect(again.status).toBe(409);
    expect((await json(again)).error?.message).toContain('Friend');
    const d = await json<{ order: { paymentStatus: string; payment: { decidedBy: string } }; emails: { kind: string }[]; history: { action: string; actor: string }[] }>(await api(`/orders/${o.id}`));
    expect(d.data.order.paymentStatus).toBe('approved');
    expect(d.data.order.payment.decidedBy).toBe('Friend');
    expect(d.data.emails.map((e) => e.kind)).toContain('order_approved');
    expect(d.data.history.find((h) => h.action === 'payment.approved')?.actor).toBe('admin:friend@example.com');
    const rev = await env.DB.prepare(`SELECT COUNT(*) AS n FROM revenue_records WHERE order_id = ?`).bind(o.id).first<{ n: number }>();
    expect(rev?.n).toBeGreaterThan(0);
  });

  it('rejects with a known reason only', async () => {
    const o = await order();
    expect((await api(`/orders/${o.id}/reject`, { method: 'POST', json: { reason: 'nope' } })).status).toBe(400);
    expect((await api(`/orders/${o.id}/reject`, { method: 'POST', json: { reason: 'amt' } })).status).toBe(200);
    const d = await json<{ order: { paymentStatus: string; payment: { rejectedReason: string } } }>(await api(`/orders/${o.id}`));
    expect(d.data.order.payment.rejectedReason).toBe('amt');
  });

  it('fixes the email and resends a fresh link (old link stops working)', async () => {
    const o = await order(['p_lr_golden'], 'typo@exmaple.com');
    await env.PRODUCTS.put('products/golden/a.zip', 'zip');
    await env.DB.prepare(`INSERT OR IGNORE INTO product_files (id, product_id, r2_key, file_name, size_bytes) VALUES ('pf_g1', 'p_lr_golden', 'products/golden/a.zip', 'a.zip', 3)`).run();
    expect((await api(`/orders/${o.id}/resend`, { method: 'POST' })).status).toBe(409); // not approved yet
    await api(`/orders/${o.id}/approve`, { method: 'POST' });
    const jobs1 = (await claimMailJobs(env, 20)).filter((j) => j.to === 'typo@exmaple.com');
    const oldToken = jobs1.find((j) => j.body.includes('/download/'))!.body.match(/\/download\/([A-Za-z0-9_-]{43})/)![1]!;

    expect((await api(`/orders/${o.id}/email`, { method: 'PUT', json: { email: 'not-an-email' } })).status).toBe(400);
    expect((await api(`/orders/${o.id}/email`, { method: 'PUT', json: { email: 'Typo@Example.com' } })).status).toBe(200);
    expect((await api(`/orders/${o.id}/resend`, { method: 'POST' })).status).toBe(200);
    const jobs2 = (await claimMailJobs(env, 20)).filter((j) => j.to === 'typo@example.com');
    expect(jobs2.filter((j) => j.body.includes('/download/'))).toHaveLength(1);
    const newToken = jobs2.find((j) => j.body.includes('/download/'))!.body.match(/\/download\/([A-Za-z0-9_-]{43})/)![1]!;
    expect((await resolveDownloadToken(env.DB, oldToken)).ok).toBe(false);
    expect((await resolveDownloadToken(env.DB, newToken)).ok).toBe(true);
  });

  it('retries a failed email', async () => {
    const o = await order();
    await env.DB.prepare(`INSERT INTO email_outbox (id, kind, order_id, to_email, status, attempts) VALUES ('eml_failed1', 'order_received', ?, 'x@example.com', 'failed', 3)`).bind(o.id).run();
    const list = await json<{ emails: { id: string }[] }>(await api('/emails/failed'));
    expect(list.data.emails.map((e) => e.id)).toContain('eml_failed1');
    expect((await api('/emails/eml_failed1/retry', { method: 'POST' })).status).toBe(200);
    expect((await api('/emails/eml_failed1/retry', { method: 'POST' })).status).toBe(409);
  });

  it('serves the slip privately with a sandbox CSP', async () => {
    const o = await order();
    await env.SLIPS.put('slips/test.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    await env.DB.prepare(`UPDATE payments SET slip_key = 'slips/test.png', slip_type = 'image/png' WHERE order_id = ?`).bind(o.id).run();
    const res = await api(`/orders/${o.id}/slip`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('home stats', async () => {
    const s = await json<{ pendingOrders: number; storage: { limitBytes: number } }>(await api('/stats'));
    expect(s.data.pendingOrders).toBeGreaterThan(0);
    expect(s.data.storage.limitBytes).toBe(8 * 1024 ** 3);
  });
});

describe('products', () => {
  const base = {
    slug: 'street-tones',
    platform: 'lightroom',
    ownerPartnerId: 'partner_lightroom',
    priceMmk: 18000,
    salePriceMmk: null,
    status: 'active',
    en: { name: 'Street Tones', tagline: 'Gritty city look', includes: ['10 presets'] },
    my: { name: 'လမ်းမ အရောင်' },
  };
  let id = '';

  it('creates as draft (active needs files first) and validates input', async () => {
    expect((await api('/products', { method: 'POST', json: base })).status).toBe(400);
    expect((await api('/products', { method: 'POST', json: { ...base, status: 'draft', slug: 'Bad Slug' } })).status).toBe(400);
    expect((await api('/products', { method: 'POST', json: { ...base, status: 'draft', salePriceMmk: 20000 } })).status).toBe(400);
    expect((await api('/products', { method: 'POST', json: { ...base, status: 'draft', slug: 'yangon-dusk' } })).status).toBe(409);
    const res = await api('/products', { method: 'POST', json: { ...base, status: 'draft' } });
    expect(res.status).toBe(201);
    id = (await json<{ id: string }>(res)).data.id;
    // Draft products are not in the public shop
    const shop = await json<{ products: { slug: string }[] }>(await send(new Request('http://localhost/api/products')));
    expect(shop.data.products.map((p) => p.slug)).not.toContain('street-tones');
  });

  it('uploads a file, then can go active and appears in the shop', async () => {
    expect((await api(`/products/${id}`, { method: 'PUT', json: base })).status).toBe(400); // no files yet
    const form = new FormData();
    form.append('file', new File(['preset-bytes'], '../../Street Tones v1.zip'));
    const up = await api(`/products/${id}/files`, { method: 'POST', form });
    expect(up.status).toBe(201);
    const file = (await json<{ id: string; fileName: string }>(up)).data;
    expect(file.fileName).toBe('Street Tones v1.zip');
    expect((await api(`/products/${id}`, { method: 'PUT', json: base })).status).toBe(200);
    const shop = await json<{ products: { slug: string; name: { my: string } }[] }>(await send(new Request('http://localhost/api/products')));
    expect(shop.data.products.find((p) => p.slug === 'street-tones')?.name.my).toBe('လမ်းမ အရောင်');
    const list = await json<{ products: { id: string; files: { id: string }[] }[] }>(await api('/products'));
    expect(list.data.products.find((p) => p.id === id)?.files).toHaveLength(1);
  });

  it('a removed file is no longer downloadable, but old history stays', async () => {
    const o = await order([id]);
    await api(`/orders/${o.id}/approve`, { method: 'POST' });
    const list = await json<{ products: { id: string; files: { id: string }[] }[] }>(await api('/products'));
    const fileId = list.data.products.find((p) => p.id === id)!.files[0]!.id;
    expect((await api(`/products/${id}/files/${fileId}`, { method: 'DELETE' })).status).toBe(200);
    const row = await env.DB.prepare(`SELECT removed_at FROM product_files WHERE id = ?`).bind(fileId).first<{ removed_at: string | null }>();
    expect(row?.removed_at).toBeTruthy();
    const after = await json<{ products: { id: string; files: unknown[] }[] }>(await api('/products'));
    expect(after.data.products.find((p) => p.id === id)?.files).toHaveLength(0);
  });

  it('bundles may only contain real, non-bundle products', async () => {
    const bad = await api('/products', { method: 'POST', json: { ...base, slug: 'bad-bundle', status: 'draft', isBundle: true, bundleItems: ['p_lr_bundle'] } });
    expect(bad.status).toBe(400);
    const good = await api('/products', { method: 'POST', json: { ...base, slug: 'good-bundle', status: 'active', isBundle: true, bundleItems: ['p_lr_dusk', 'p_lr_golden'] } });
    expect(good.status).toBe(201);
  });

  it('uploads preview images (real images only) and serves them publicly', async () => {
    const fake = new FormData();
    fake.append('file', new File(['<svg onload=alert(1)>'], 'x.png', { type: 'image/png' }));
    expect((await api(`/products/${id}/images`, { method: 'POST', form: fake })).status).toBe(400);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const form = new FormData();
    form.append('file', new File([png], 'cover.png'));
    const up = await api(`/products/${id}/images`, { method: 'POST', form });
    expect(up.status).toBe(201);
    const { url } = (await json<{ url: string }>(up)).data;
    const pub = await send(new Request(`http://localhost${url}`));
    expect(pub.status).toBe(200);
    expect(pub.headers.get('content-type')).toBe('image/png');
    expect((await send(new Request('http://localhost/media/kbzpay/../secret'))).status).toBe(404);
  });

  it('real before images: upload, shown in the shop, never faked', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]);
    const list = await json<{ products: { id: string; images: { id: string; beforeUrl: string | null }[] }[] }>(await api('/products'));
    const img = list.data.products.find((p) => p.id === id)!.images[0]!;
    expect(img.beforeUrl).toBeNull();
    const shop1 = await json<{ products: { slug: string; beforeImages: (string | null)[] }[] }>(await send(new Request('http://localhost/api/products')));
    expect(shop1.data.products.find((p) => p.slug === 'street-tones')?.beforeImages).toEqual([null]);
    const form = new FormData();
    form.append('file', new File([png], 'before.png'));
    const up = await api(`/products/${id}/images/${img.id}/before`, { method: 'POST', form });
    expect(up.status).toBe(201);
    const { beforeUrl } = (await json<{ beforeUrl: string }>(up)).data;
    expect((await send(new Request(`http://localhost${beforeUrl}`))).status).toBe(200);
    const shop2 = await json<{ products: { slug: string; beforeImages: (string | null)[] }[] }>(await send(new Request('http://localhost/api/products')));
    expect(shop2.data.products.find((p) => p.slug === 'street-tones')?.beforeImages).toEqual([beforeUrl]);
    expect((await api(`/products/${id}/images/${img.id}/before`, { method: 'DELETE' })).status).toBe(200);
    expect((await send(new Request(`http://localhost${beforeUrl}`))).status).toBe(404);
  });

  it('safeFileName strips paths and odd characters', () => {
    expect(safeFileName('C:\\Users\\x\\Dusk "v2".zip')).toBe('Dusk _v2_.zip');
    expect(safeFileName('..')).toBe('file');
    expect(safeFileName('ရန်ကုန်.zip')).toBe('ရန်ကုန်.zip');
  });
});

describe('settings & admins', () => {
  it('saves KBZPay and download settings', async () => {
    const res = await api('/settings', { method: 'PUT', json: { kbzpayAccountName: 'Maung Kyaw Hlaing', kbzpayPhone: '09 123 456 789', downloadLinkDays: 14, downloadMaxPerFile: 5 } });
    expect(res.status).toBe(200);
    const s = await json<{ kbzpay: { accountName: string }; downloads: { linkDays: number } }>(await api('/settings'));
    expect(s.data.kbzpay.accountName).toBe('Maung Kyaw Hlaing');
    expect(s.data.downloads.linkDays).toBe(14);
    expect((await api('/settings', { method: 'PUT', json: { kbzpayAccountName: 'x', kbzpayPhone: 'abc', downloadLinkDays: 7, downloadMaxPerFile: 10 } })).status).toBe(400);
  });

  it('only the owner manages admins and revenue rules', async () => {
    const add = { email: 'new@example.com', name: 'New', role: 'viewer', partnerId: null, isActive: true };
    expect((await api('/admins', { method: 'POST', json: add, as: 'friend@example.com' })).status).toBe(403);
    expect((await api('/admins', { method: 'POST', json: add })).status).toBe(201);
    expect((await api('/admins', { method: 'POST', json: add })).status).toBe(409);
    expect((await api('/admins/adm_owner', { method: 'PUT', json: { email: 'hello@taggerth.com', name: 'Eric', role: 'viewer', partnerId: null, isActive: true } })).status).toBe(400);
    expect((await api('/revenue-rules', { method: 'POST', json: { ownerSharePct: 70, effectiveFrom: '2020-01-01' } })).status).toBe(400);
    expect((await api('/revenue-rules', { method: 'POST', json: { ownerSharePct: 70, effectiveFrom: '2099-01-01' }, as: 'friend@example.com' })).status).toBe(403);
    expect((await api('/revenue-rules', { method: 'POST', json: { ownerSharePct: 70, effectiveFrom: '2099-01-01' } })).status).toBe(201);
  });

  it('renames a partner', async () => {
    expect((await api('/partners/partner_lightroom', { method: 'PUT', json: { name: 'Ma Su', email: '' } })).status).toBe(200);
  });
});

describe('reports', () => {
  it('Yangon date ranges', () => {
    expect(yangonRange('2026-12-01', '2026-12-31')).toEqual({ fromIso: '2026-11-30T17:30:00.000Z', toIso: '2026-12-31T17:30:00.000Z' });
    expect(() => yangonRange('2026-12-05', '2026-12-01')).toThrow();
  });

  it('partner totals and expense split', async () => {
    const today = new Date(Date.now() + 390 * 60000).toISOString().slice(0, 10);
    await api('/expenses', { method: 'POST', json: { spentOn: today, description: 'Domain', amountMmk: 30001, paidByPartnerId: 'partner_resolve', split: 'equal' } });
    await api('/expenses', { method: 'POST', json: { spentOn: today, description: 'Ads', amountMmk: 10000, paidByPartnerId: 'partner_lightroom', split: 'payer_only' } });
    const r = await buildReport(env.DB, today, today, false);
    const lr = r.partners.find((p) => p.partnerId === 'partner_lightroom')!;
    const dr = r.partners.find((p) => p.partnerId === 'partner_resolve')!;
    expect(lr.expenseShareMmk).toBe(15000 + 10000);
    expect(dr.expenseShareMmk).toBe(15001);
    expect(dr.expenseBalanceMmk).toBe(30001 - 15001);
    expect(lr.revenueMmk + dr.revenueMmk).toBeGreaterThan(0);
    expect(lr.profitMmk).toBe(lr.revenueMmk - lr.expenseShareMmk);
    const viaApi = await json<{ report: { orders: { approved: number } } }>(await api(`/reports?from=${today}&to=${today}`));
    expect(viaApi.data.report.orders.approved).toBeGreaterThan(0);
    expect((await api('/reports?from=bad')).status).toBe(400);
  });

  it('CSV export (Excel-safe)', async () => {
    expect(toCsv([['=1+1', 'a,b', 'say "hi"']])).toBe('\uFEFF\'=1+1,"a,b","say ""hi"""\r\n');
    const o = await order(['p_lr_dusk']);
    await env.DB.prepare(`UPDATE orders SET customer_name = '=HYPERLINK("x")' WHERE id = ?`).bind(o.id).run();
    const res = await api('/reports/orders.csv');
    expect(res.headers.get('content-disposition')).toContain('attachment');
    const csv = await res.text();
    expect(csv).toContain(o.publicNo);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
