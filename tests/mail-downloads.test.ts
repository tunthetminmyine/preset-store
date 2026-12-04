// Phase 6: signed mail API (claim/ack), email rendering, download links and the download page.
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHandler } from '../src/worker/index';
import { approvePayment, rejectPayment } from '../src/worker/services/decisions';
import { claimMailJobs, ackMailJobs } from '../src/worker/services/mail';
import { createOrder } from '../src/worker/services/orders';
import { createTestEnv } from './helpers/env';
import type { TestEnv } from './helpers/env';

const SECRET = 'test-mail-secret-0123456789abcdef0123';
let t: TestEnv;
let env: Env;
const handler = createHandler({ verifyTurnstile: async () => ({ success: true, errorCodes: [] }) });
const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
const decider = { adminId: 'adm_owner', name: 'Owner', actor: 'test' };

beforeAll(async () => {
  t = await createTestEnv({ seed: true });
  env = { ...t.env, MAIL_HMAC_SECRET: SECRET, SITE_URL: 'https://shop.test' } as Env;
  await env.DB.prepare(`INSERT OR REPLACE INTO admin_users (id, email, name, role) VALUES ('adm_owner', 'o@x.test', 'Owner', 'owner')`).run();
  // Files: Yangon Dusk has two, Monsoon one (bundle p_lr_bundle contains both products).
  const files = [
    ['pf_a', 'p_lr_dusk', 'products/dusk/Yangon-Dusk.zip', 'Yangon-Dusk.zip'],
    ['pf_b', 'p_lr_dusk', 'products/dusk/Install-Guide.pdf', 'Install-Guide.pdf'],
    ['pf_c', 'p_lr_monsoon', 'products/monsoon/Monsoon.zip', 'Monsoon.zip'],
  ];
  for (const [id, product, key, name] of files) {
    await env.PRODUCTS.put(key!, `content of ${name}`, { httpMetadata: { contentType: 'application/zip' } });
    await env.DB.prepare(`INSERT INTO product_files (id, product_id, r2_key, file_name, size_bytes) VALUES (?, ?, ?, ?, ?)`).bind(id, product, key, name, 20).run();
  }
});
afterAll(async () => {
  await t?.dispose();
});

let n = 0;
const order = (productIds = ['p_lr_dusk'], lang: 'en' | 'my' = 'en', name = 'Aung <script>') =>
  createOrder(env.DB, { productIds, customerName: name, customerEmail: `c${++n}@example.com`, lang, txnRef: `ML-${Date.now()}-${n}`, slipKey: null, isSample: true });

function signed(path: string, payload: unknown, opts: { secret?: string; ts?: number; nonce?: string } = {}) {
  const body = JSON.stringify(payload);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const nonce = opts.nonce ?? randomUUID().replace(/-/g, '');
  const sig = createHmac('sha256', opts.secret ?? SECRET).update(['POST', path, ts, nonce, body].join('\n')).digest('hex');
  return new Request(`http://localhost${path}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-timestamp': ts, 'x-nonce': nonce, 'x-signature': sig } });
}
const send = (req: Request) => handler.fetch!(req as Parameters<NonNullable<typeof handler.fetch>>[0], env, ctx);
const get = (path: string, method = 'GET') => send(new Request(`http://localhost${path}`, { method }));
/** Drain everything currently queued (so each test starts clean). */
async function drain() {
  for (;;) {
    const jobs = await claimMailJobs(env, 20);
    if (!jobs.length) return;
    await ackMailJobs(env, jobs.map((j) => ({ id: j.id, status: 'sent' as const })));
  }
}

describe('mail API authentication', () => {
  it('accepts a correctly signed request', async () => {
    const res = await send(signed('/api/mail/ping', {}));
    expect(res.status).toBe(200);
  });
  it('rejects a wrong secret, an old timestamp and a replayed nonce', async () => {
    expect((await send(signed('/api/mail/ping', {}, { secret: 'wrong-secret-wrong-secret-wrong-secret' }))).status).toBe(401);
    expect((await send(signed('/api/mail/claim', {}, { ts: Math.floor(Date.now() / 1000) - 600 }))).status).toBe(401);
    const nonce = randomUUID().replace(/-/g, '');
    expect((await send(signed('/api/mail/ping', {}, { nonce }))).status).toBe(200);
    expect((await send(signed('/api/mail/ping', {}, { nonce }))).status).toBe(401);
  });
  it('rejects a body changed after signing', async () => {
    const req = signed('/api/mail/claim', { limit: 1 });
    const tampered = new Request(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify({ limit: 20 }) });
    expect((await send(tampered)).status).toBe(401);
  });
  it('refuses to work with a missing or short server secret', async () => {
    const res = await handler.fetch!(signed('/api/mail/ping', {}) as any, { ...env, MAIL_HMAC_SECRET: '' } as Env, ctx);
    expect(res.status).toBe(401);
  });
});

describe('emails', () => {
  it('order received: rendered in the customer language, HTML-escaped, then marked sent', async () => {
    await drain();
    const o = await order(['p_lr_dusk'], 'my');
    const res = await send(signed('/api/mail/claim', { limit: 5 }));
    const { jobs } = ((await res.json()) as any).data;
    expect(jobs).toHaveLength(1);
    expect(jobs[0].to).toBe(`c${n}@example.com`);
    expect(jobs[0].subject).toContain(o.publicNo);
    expect(jobs[0].subject).toContain('လက်ခံရရှိ');
    expect(jobs[0].htmlBody).toContain('Aung &lt;script&gt;');
    expect(jobs[0].htmlBody).not.toContain('<script>');
    expect(jobs[0].body).toContain(`https://shop.test/order/${o.id}`);
    expect(jobs[0].replyTo).toBe('hello@taggerth.com');

    // Same job is not handed out twice while claimed.
    expect(((await (await send(signed('/api/mail/claim', { limit: 5 }))).json()) as any).data.jobs).toHaveLength(0);
    await send(signed('/api/mail/ack', { results: [{ id: jobs[0].id, status: 'sent' }] }));
    expect((await env.DB.prepare(`SELECT status FROM email_outbox WHERE id = ?`).bind(jobs[0].id).first<{ status: string }>())!.status).toBe('sent');
  });

  it('approved: email carries a download link; DB stores only its hash; ack marks the order email_sent', async () => {
    const o = await order(['p_lr_dusk']);
    await drain();
    await approvePayment(env.DB, o.id, decider);
    const [job] = await claimMailJobs(env, 5);
    expect(job!.subject).toContain('download');
    const link = job!.body.match(/https:\/\/shop\.test\/download\/([A-Za-z0-9_-]{43})/);
    expect(link).toBeTruthy();
    const token = link![1]!;
    const stored = await env.DB.prepare(`SELECT token_hash FROM download_tokens WHERE order_id = ?`).bind(o.id).first<{ token_hash: string }>();
    expect(stored!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored!.token_hash).not.toContain(token);
    await ackMailJobs(env, [{ id: job!.id, status: 'sent' }]);
    expect((await env.DB.prepare(`SELECT fulfillment_status FROM orders WHERE id = ?`).bind(o.id).first<{ fulfillment_status: string }>())!.fulfillment_status).toBe('email_sent');
  });

  it('rejected: email explains the reason', async () => {
    const o = await order(['p_lr_dusk']);
    await drain();
    await rejectPayment(env.DB, o.id, 'amt', decider);
    const [job] = await claimMailJobs(env, 5);
    expect(job!.body).toContain('Amount does not match');
    await ackMailJobs(env, [{ id: job!.id, status: 'sent' }]);
  });

  it('retries a failed send, gives up after 3 attempts and alerts the partners on Telegram', async () => {
    await drain();
    const o = await order(['p_lr_dusk']);
    for (let i = 0; i < 3; i++) {
      const [job] = await claimMailJobs(env, 5);
      expect(job).toBeTruthy();
      await ackMailJobs(env, [{ id: job!.id, status: 'failed', error: 'Service invoked too many times' }]);
    }
    expect(await claimMailJobs(env, 5)).toHaveLength(0);
    const row = await env.DB.prepare(`SELECT status, attempts FROM email_outbox WHERE order_id = ? AND kind = 'order_received'`).bind(o.id).first();
    expect(row).toEqual({ status: 'failed', attempts: 3 });
    const alert = await env.DB.prepare(`SELECT payload_json FROM telegram_outbox WHERE kind = 'alert' AND order_id = ?`).bind(o.id).first<{ payload_json: string }>();
    expect(alert!.payload_json).toContain('Email failed 3 times');
  });

  it('a job claimed but never acknowledged becomes available again after 5 minutes', async () => {
    await drain();
    await order(['p_lr_dusk']);
    const now = Date.now();
    const [first] = await claimMailJobs(env, 5, new Date(now));
    expect(await claimMailJobs(env, 5, new Date(now + 60_000))).toHaveLength(0);
    const [again] = await claimMailJobs(env, 5, new Date(now + 6 * 60_000));
    expect(again!.id).toBe(first!.id);
    await ackMailJobs(env, [{ id: again!.id, status: 'sent' }]);
  });
});

async function approvedWithLink(productIds: string[]) {
  const o = await order(productIds);
  await drain();
  await approvePayment(env.DB, o.id, decider);
  const [job] = await claimMailJobs(env, 5);
  await ackMailJobs(env, [{ id: job!.id, status: 'sent' }]);
  return { order: o, token: job!.body.match(/\/download\/([A-Za-z0-9_-]{43})/)![1]! };
}

describe('download page and files', () => {
  it('landing page lists files and counts nothing (safe against email link scanners)', async () => {
    const { token } = await approvedWithLink(['p_lr_dusk']);
    const res = await get(`/download/${token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain('Yangon-Dusk.zip');
    expect(html).toContain('Install-Guide.pdf');
    expect(html).toContain('10 of 10 downloads left');
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM download_events`).first<{ n: number }>()).toEqual({ n: 0 });
  });

  it('POST streams the file as an attachment and counts it', async () => {
    const { token } = await approvedWithLink(['p_lr_dusk']);
    const res = await get(`/download/${token}/pf_a`, 'POST');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="Yangon-Dusk.zip"');
    expect(await res.text()).toBe('content of Yangon-Dusk.zip');
    expect(await (await get(`/download/${token}`)).text()).toContain('9 of 10 downloads left');
  });

  it('enforces the per-file limit', async () => {
    await env.DB.prepare(`UPDATE settings SET value = '2' WHERE key = 'download_max_per_file'`).run();
    const { token } = await approvedWithLink(['p_lr_dusk']);
    expect((await get(`/download/${token}/pf_b`, 'POST')).status).toBe(200);
    expect((await get(`/download/${token}/pf_b`, 'POST')).status).toBe(200);
    expect((await get(`/download/${token}/pf_b`, 'POST')).status).toBe(429);
    expect((await get(`/download/${token}/pf_a`, 'POST')).status).toBe(200); // other files unaffected
    await env.DB.prepare(`UPDATE settings SET value = '10' WHERE key = 'download_max_per_file'`).run();
  });

  it('does not serve files from other orders', async () => {
    const { token } = await approvedWithLink(['p_lr_dusk']);
    expect((await get(`/download/${token}/pf_c`, 'POST')).status).toBe(404);
  });

  it('bundle orders include the files of the bundled products', async () => {
    const { token } = await approvedWithLink(['p_lr_bundle']);
    const html = await (await get(`/download/${token}`)).text();
    expect(html).toContain('Yangon-Dusk.zip');
    expect(html).toContain('Monsoon.zip');
  });

  it('expired, replaced and unknown links are refused', async () => {
    const { order: o, token } = await approvedWithLink(['p_lr_dusk']);
    await env.DB.prepare(`UPDATE download_tokens SET expires_at = '2000-01-01T00:00:00.000Z' WHERE order_id = ?`).bind(o.id).run();
    expect((await get(`/download/${token}`)).status).toBe(410);
    expect((await get(`/download/${token}/pf_a`, 'POST')).status).toBe(410);

    const second = await approvedWithLink(['p_lr_dusk']);
    // Resending the links issues a new token and revokes the old one.
    await env.DB.prepare(`INSERT INTO email_outbox (id, kind, order_id, to_email) VALUES ('eml_resend', 'links_resent', ?, 'x@example.com')`).bind(second.order.id).run();
    const [resent] = await claimMailJobs(env, 5);
    const newToken = resent!.body.match(/\/download\/([A-Za-z0-9_-]{43})/)![1]!;
    expect((await get(`/download/${second.token}`)).status).toBe(410);
    expect((await get(`/download/${newToken}`)).status).toBe(200);
    await ackMailJobs(env, [{ id: resent!.id, status: 'sent' }]);

    expect((await get(`/download/${'A'.repeat(43)}`)).status).toBe(404);
    expect((await get(`/download/short`)).status).toBe(404);
    expect((await get(`/download/${"'; DROP TABLE orders; --"}`)).status).toBe(404);
  });

  it('a link stops working if the order is no longer approved', async () => {
    const { order: o, token } = await approvedWithLink(['p_lr_dusk']);
    await env.DB.prepare(`UPDATE orders SET payment_status = 'rejected' WHERE id = ?`).bind(o.id).run();
    expect((await get(`/download/${token}`)).status).toBe(410);
  });
});
