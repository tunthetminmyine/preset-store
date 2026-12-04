// Worker entry: the /api backend. Static files (the React site) are served by Cloudflare before this runs.
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { SLIP_MAX_BYTES } from '../shared/validation';
import { listActiveProducts } from './db/products';
import { ApiError, fail, ok } from './lib/http';
import { safeEqual } from './lib/telegram';
import type { Fetcher } from './lib/telegram';
import { verifyTurnstile } from './lib/turnstile';
import type { TurnstileVerifier } from './lib/turnstile';
import { createAdminApp } from './routes/admin';
import { handleDownload } from './routes/download';
import { handleCreateOrder } from './routes/orders';
import { ackMailJobs, claimMailJobs, verifyMailRequest } from './services/mail';
import type { AckItem } from './services/mail';
import { getPublicOrder } from './services/orders';
import { quoteCart } from './services/quote';
import { handleTelegramUpdate, processTelegramOutbox } from './services/telegram';
import type { TgUpdate } from './services/telegram';

export type AppEnv = { Bindings: Env };

/** Things tests can replace (e.g. the Turnstile check, which would otherwise call Cloudflare). */
export interface AppDeps {
  verifyTurnstile: TurnstileVerifier;
  /** fetch used for Telegram calls (tests pass a fake). */
  telegramFetch: Fetcher;
  /** fetch used to load Cloudflare Access signing keys (tests pass a fake). */
  accessFetch: Fetcher;
}

/** Background jobs, run every 5 minutes by the Cron Trigger (and right after each new order). */
export async function runHousekeeping(env: Env, deps: Partial<AppDeps> = {}) {
  const telegram = await processTelegramOutbox(env, deps.telegramFetch);
  // Rate-limit rows older than a day are no longer needed.
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM rate_limits WHERE window_start < ?`).bind(cutoff),
    env.DB.prepare(`DELETE FROM mail_nonces WHERE created_at < ?`).bind(cutoff),
  ]);
  return { telegram };
}

async function getSettings(db: D1Database, keys: string[]): Promise<Record<string, string>> {
  const { results } = await db
    .prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => '?').join(', ')})`)
    .bind(...keys)
    .all<{ key: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

export function createApp(deps: Partial<AppDeps> = {}) {
  const verify = deps.verifyTurnstile ?? verifyTurnstile;
  const app = new Hono<AppEnv>().basePath('/api');

  // Security + caching headers for every API response.
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  app.get('/health', (c) => ok(c, { status: 'ok', env: c.env.APP_ENV }));

  app.get('/products', async (c) => {
    const products = await listActiveProducts(c.env.DB);
    // Short browser cache: the catalogue changes rarely and this saves D1 reads.
    c.header('Cache-Control', 'public, max-age=60');
    return ok(c, { products });
  });

  app.get('/products/:slug', async (c) => {
    const slug = c.req.param('slug');
    const product = (await listActiveProducts(c.env.DB)).find((p) => p.slug === slug);
    if (!product) return fail(c, 404, 'NOT_FOUND', 'Product not found.');
    c.header('Cache-Control', 'public, max-age=60');
    return ok(c, { product });
  });

  /** What the checkout page needs: KBZPay details, Turnstile site key, upload limit. */
  app.get('/settings/public', async (c) => {
    const s = await getSettings(c.env.DB, ['kbzpay_account_name', 'kbzpay_phone', 'kbzpay_qr_key']);
    c.header('Cache-Control', 'public, max-age=60');
    return ok(c, {
      kbzpay: { accountName: s.kbzpay_account_name ?? '', phone: s.kbzpay_phone ?? '', hasQr: !!s.kbzpay_qr_key },
      turnstileSiteKey: c.env.TURNSTILE_SITE_KEY,
      maxSlipBytes: SLIP_MAX_BYTES,
    });
  });

  /** The KBZPay QR image, streamed from the MEDIA bucket. */
  app.get('/kbzpay-qr', async (c) => {
    const { kbzpay_qr_key: key } = await getSettings(c.env.DB, ['kbzpay_qr_key']);
    const obj = key ? await c.env.MEDIA.get(key) : null;
    if (!obj) return fail(c, 404, 'NOT_FOUND', 'No QR code yet.');
    return new Response(obj.body, {
      headers: {
        'Content-Type': obj.httpMetadata?.contentType ?? 'image/png',
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  const quoteBody = z.object({ productIds: z.array(z.string().min(1).max(64)).min(1).max(50) });

  app.post('/cart/quote', async (c) => {
    const parsed = quoteBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, 'BAD_REQUEST', 'Invalid cart.');
    const quote = await quoteCart(c.env.DB, parsed.data.productIds);
    // Only what the browser needs (no owner / internal fields).
    return ok(c, {
      lines: quote.lines.map((l) => ({ productId: l.productId, listPriceMmk: l.listPriceMmk, unitPriceMmk: l.unitPriceMmk })),
      totals: quote.totals,
    });
  });

  app.post('/orders', async (c) => {
    const res = await handleCreateOrder(c, verify);
    if (res.status === 201) {
      // Post the new order to Telegram straight away (the cron retries if this fails).
      const job = processTelegramOutbox(c.env, deps.telegramFetch).catch((e: unknown) => console.error('telegram', e));
      try {
        c.executionCtx.waitUntil(job);
      } catch {
        await job; // no execution context (some test setups)
      }
    }
    return res;
  });

  /** Telegram calls this when someone taps a button or sends a command. */
  app.post('/telegram/webhook', async (c) => {
    const secret = c.env.TELEGRAM_WEBHOOK_SECRET ?? '';
    const given = c.req.header('x-telegram-bot-api-secret-token') ?? '';
    if (secret.length < 16 || !safeEqual(given, secret)) return fail(c, 401, 'UNAUTHORIZED', 'Unauthorized.');
    const update = (await c.req.json().catch(() => null)) as TgUpdate | null;
    if (!update || typeof update.update_id !== 'number') return fail(c, 400, 'BAD_REQUEST', 'Bad update.');
    try {
      await handleTelegramUpdate(c.env, update, deps.telegramFetch);
    } catch (err) {
      // Answer 200 anyway so Telegram doesn't resend the same tap again and again.
      console.error('telegram webhook', err);
    }
    return ok(c, { received: true });
  });

  // ── Email: Apps Script pulls jobs and reports results (HMAC-signed, see services/mail.ts) ──
  const mailAuth = async (c: Context<AppEnv>, body: string) =>
    verifyMailRequest(c.env.DB, c.env.MAIL_HMAC_SECRET ?? '', {
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      timestamp: c.req.header('x-timestamp') ?? null,
      nonce: c.req.header('x-nonce') ?? null,
      signature: c.req.header('x-signature') ?? null,
      body,
    });

  app.post('/mail/claim', async (c) => {
    const body = await c.req.text();
    const auth = await mailAuth(c, body);
    if (!auth.ok) {
      console.warn('mail auth failed:', auth.reason);
      return fail(c, 401, 'UNAUTHORIZED', 'Unauthorized.');
    }
    const parsed = z.object({ limit: z.number().int().min(1).max(20).default(10) }).safeParse(JSON.parse(body || '{}'));
    if (!parsed.success) return fail(c, 400, 'BAD_REQUEST', 'Bad request.');
    return ok(c, { jobs: await claimMailJobs(c.env, parsed.data.limit) });
  });

  /** Apps Script "Test connection" button: checks the URL + shared secret without touching any email. */
  app.post('/mail/ping', async (c) => {
    const auth = await mailAuth(c, await c.req.text());
    if (!auth.ok) return fail(c, 401, 'UNAUTHORIZED', `Unauthorized (${auth.reason}).`);
    return ok(c, { pong: true });
  });

  app.post('/mail/ack', async (c) => {
    const body = await c.req.text();
    const auth = await mailAuth(c, body);
    if (!auth.ok) return fail(c, 401, 'UNAUTHORIZED', 'Unauthorized.');
    const parsed = z
      .object({ results: z.array(z.object({ id: z.string().max(64), status: z.enum(['sent', 'failed']), error: z.string().max(1000).optional() })).max(50) })
      .safeParse(JSON.parse(body || '{}'));
    if (!parsed.success) return fail(c, 400, 'BAD_REQUEST', 'Bad request.');
    return ok(c, await ackMailJobs(c.env, parsed.data.results as AckItem[]));
  });

  /** Local development only: run background jobs on demand (there is no cron on your PC). */
  app.post('/dev/housekeeping', async (c) => {
    if (c.env.APP_ENV !== 'development') return fail(c, 404, 'NOT_FOUND', 'Not found.');
    return ok(c, await runHousekeeping(c.env, deps));
  });

  app.get('/orders/:id', async (c) => {
    const id = c.req.param('id');
    if (!/^ord_[0-9a-z]{26}$/.test(id)) return fail(c, 404, 'NOT_FOUND', 'Order not found.');
    const order = await getPublicOrder(c.env.DB, id);
    if (!order) return fail(c, 404, 'NOT_FOUND', 'Order not found.');
    return ok(c, { order });
  });

  // Admin dashboard API (Cloudflare Access + admin_users). See routes/admin.ts.
  app.route('/admin', createAdminApp({ accessFetch: deps.accessFetch }));

  app.notFound((c) => fail(c, 404, 'NOT_FOUND', 'Not found.'));

  // Never leak stack traces or SQL to the browser.
  app.onError((err, c) => {
    if (err instanceof ApiError) return fail(c, err.status, err.code, err.message);
    console.error('Unhandled error', err);
    return fail(c, 500, 'INTERNAL', 'Something went wrong. Please try again.');
  });

  return app;
}

/** Public product images uploaded from the dashboard (MEDIA bucket, keys under products/). */
async function serveMedia(request: Request, env: Env, url: URL): Promise<Response> {
  const key = decodeURIComponent(url.pathname.slice('/media/'.length));
  if (!/^products\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/.test(key) || !['GET', 'HEAD'].includes(request.method)) {
    return new Response('Not found', { status: 404 });
  }
  const obj = await env.MEDIA.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(request.method === 'HEAD' ? null : obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      // Keys never change content (a new upload gets a new key), so browsers can keep them for a year.
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      ETag: obj.httpEtag,
    },
  });
}

export function createHandler(deps: Partial<AppDeps> = {}): ExportedHandler<Env> {
  const app = createApp(deps);
  return {
    async scheduled(_controller, env, ctx) {
      ctx.waitUntil(runHousekeeping(env, deps).then((r) => console.log('housekeeping', JSON.stringify(r))));
    },
    fetch(request, env, ctx) {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/api/') || url.pathname === '/api') return app.fetch(request, env, ctx);
      if (url.pathname.startsWith('/media/')) return serveMedia(request, env, url);
      // The dashboard calls its API under /admin/api/… so ONE Cloudflare Access rule (path /admin) protects both.
      if (url.pathname.startsWith('/admin/api/')) {
        const inner = new URL(url);
        inner.pathname = `/api/admin/${url.pathname.slice('/admin/api/'.length)}`;
        return app.fetch(new Request(inner, request), env, ctx);
      }
      if (url.pathname.startsWith('/download/')) {
        return handleDownload(request, env, url).catch((err: unknown) => {
          console.error('download error', err);
          return new Response('Something went wrong. Please try again.', { status: 500 });
        });
      }
      return new Response('Not found', { status: 404 });
    },
  };
}

export default createHandler();
