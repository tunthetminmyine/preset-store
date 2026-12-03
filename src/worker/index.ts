// Worker entry: the /api backend. Static files (the React site) are served by Cloudflare before this runs.
import { Hono } from 'hono';
import { z } from 'zod';
import { SLIP_MAX_BYTES } from '../shared/validation';
import { listActiveProducts } from './db/products';
import { ApiError, fail, ok } from './lib/http';
import { verifyTurnstile } from './lib/turnstile';
import type { TurnstileVerifier } from './lib/turnstile';
import { handleCreateOrder } from './routes/orders';
import { getPublicOrder } from './services/orders';
import { quoteCart } from './services/quote';

export type AppEnv = { Bindings: Env };

/** Things tests can replace (e.g. the Turnstile check, which would otherwise call Cloudflare). */
export interface AppDeps {
  verifyTurnstile: TurnstileVerifier;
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

  app.post('/orders', (c) => handleCreateOrder(c, verify));

  app.get('/orders/:id', async (c) => {
    const id = c.req.param('id');
    if (!/^ord_[0-9a-z]{26}$/.test(id)) return fail(c, 404, 'NOT_FOUND', 'Order not found.');
    const order = await getPublicOrder(c.env.DB, id);
    if (!order) return fail(c, 404, 'NOT_FOUND', 'Order not found.');
    return ok(c, { order });
  });

  app.notFound((c) => fail(c, 404, 'NOT_FOUND', 'Not found.'));

  // Never leak stack traces or SQL to the browser.
  app.onError((err, c) => {
    if (err instanceof ApiError) return fail(c, err.status, err.code, err.message);
    console.error('Unhandled error', err);
    return fail(c, 500, 'INTERNAL', 'Something went wrong. Please try again.');
  });

  return app;
}

export function createHandler(deps: Partial<AppDeps> = {}): ExportedHandler<Env> {
  const app = createApp(deps);
  return {
    fetch(request, env, ctx) {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/api/') || url.pathname === '/api') return app.fetch(request, env, ctx);
      // /download/* is handled in Phase 6. Anything else that reaches the Worker: 404.
      return new Response('Not found', { status: 404 });
    },
  };
}

export default createHandler();
