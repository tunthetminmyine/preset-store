// POST /api/orders — a customer submits their order with the KBZPay payment screenshot.
// Order of checks: size → rate limit → Turnstile → fields → slip bytes → storage cap → txn ref → R2 upload → DB.
import type { Context } from 'hono';
import { normalizeEmail, SLIP_MAX_BYTES, validateCheckout } from '../../shared/validation';
import type { Lang } from '../../shared/types';
import { ApiError, ok } from '../lib/http';
import { newId } from '../lib/ids';
import { hashIp, IMAGE_EXT, rateLimit, sniffImage, STORAGE_LIMIT_BYTES, storedBytes } from '../lib/security';
import type { TurnstileVerifier } from '../lib/turnstile';
import { createOrder, isTxnRefUsed } from '../services/orders';

export const ORDER_RATE_LIMIT = { attempts: 5, windowSeconds: 15 * 60 };
/** Whole request: slip (5 MB) + small text fields. */
const MAX_REQUEST_BYTES = SLIP_MAX_BYTES + 256 * 1024;

export async function handleCreateOrder(c: Context<{ Bindings: Env }>, verify: TurnstileVerifier) {
  const env = c.env;

  // 1. Refuse oversized uploads before reading them.
  const length = Number(c.req.header('content-length') ?? '0');
  if (length > MAX_REQUEST_BYTES) throw new ApiError(413, 'SLIP_TOO_LARGE', 'The screenshot is larger than 5 MB.');

  // 2. Rate limit per (hashed) IP address.
  const ip = c.req.header('cf-connecting-ip') ?? null;
  const ipHash = await hashIp(ip ?? 'unknown', env.IP_HASH_SALT ?? '');
  if (!(await rateLimit(env.DB, `order:${ipHash}`, ORDER_RATE_LIMIT.attempts, ORDER_RATE_LIMIT.windowSeconds))) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many attempts. Please wait 15 minutes and try again.');
  }

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new ApiError(400, 'BAD_REQUEST', 'Invalid form.');
  }
  const text = (name: string, max = 500) => {
    const v = form.get(name);
    return typeof v === 'string' ? v.slice(0, max) : '';
  };

  // 3. Bot check (Cloudflare Turnstile).
  const ts = await verify(text('cf-turnstile-response', 2048), env.TURNSTILE_SECRET_KEY ?? '', ip);
  const hostnameOk = env.APP_ENV !== 'production' || ts.hostname === env.PUBLIC_HOSTNAME;
  if (!ts.success || !hostnameOk) {
    throw new ApiError(400, 'TURNSTILE_FAILED', 'The security check failed. Please try again.');
  }

  // 4. Fields (same rules as the browser, checked again here).
  const productIds = form.getAll('productIds').filter((x): x is string => typeof x === 'string' && x.length <= 64).slice(0, 51);
  if (productIds.length === 0 || productIds.length > 50) throw new ApiError(400, 'CART_EMPTY', 'Your cart is empty.');
  const langRaw = text('lang', 5);
  const lang: Lang = langRaw === 'my' ? 'my' : 'en';
  const slipEntry = form.get('slip');
  const slip = slipEntry instanceof File ? slipEntry : null;

  // 5. Slip: real type from its first bytes, never from the browser.
  let bytes: Uint8Array | null = null;
  let slipType: ReturnType<typeof sniffImage> = null;
  if (slip && slip.size > 0 && slip.size <= SLIP_MAX_BYTES) {
    bytes = new Uint8Array(await slip.arrayBuffer());
    slipType = sniffImage(bytes);
  }
  const fieldErrors = validateCheckout({
    name: text('name', 200),
    email: text('email', 300),
    emailConfirm: text('emailConfirm', 300),
    txnRef: text('txnRef', 100),
    slip: slip ? { type: slip.size > SLIP_MAX_BYTES ? 'image/jpeg' : (slipType ?? 'invalid'), size: slip.size } : null,
    agree: text('agree', 10) === 'true',
  });
  if (Object.keys(fieldErrors).length > 0) {
    const slipProblem = fieldErrors.slip;
    if (slipProblem === 'slipType') throw new ApiError(400, 'SLIP_INVALID', 'Please upload a JPG, PNG or WebP screenshot.');
    if (slipProblem === 'slipSize') throw new ApiError(413, 'SLIP_TOO_LARGE', 'The screenshot is larger than 5 MB.');
    return c.json({ ok: false as const, error: { code: 'VALIDATION', message: 'Please check the form.', fields: fieldErrors } }, 400);
  }
  if (!bytes || !slipType) throw new ApiError(400, 'SLIP_INVALID', 'Please upload a JPG, PNG or WebP screenshot.');

  // 6. Stay inside the R2 free tier.
  if ((await storedBytes(env.DB)) + bytes.byteLength > STORAGE_LIMIT_BYTES) {
    console.error('Storage limit reached — orders paused');
    throw new ApiError(503, 'STORAGE_FULL', 'We cannot accept orders right now. Please contact us.');
  }

  // 7. Cheap duplicate check before uploading (createOrder checks again atomically).
  const txnRef = text('txnRef', 100).trim();
  if (await isTxnRefUsed(env.DB, txnRef)) {
    throw new ApiError(409, 'TXN_REF_USED', 'This transaction ID has already been used for another order.');
  }

  // 8. Store the slip privately, then create the order. If the order fails, remove the slip again.
  const now = new Date();
  const slipKey = `slips/${now.toISOString().slice(0, 7)}/${newId('slp')}.${IMAGE_EXT[slipType]}`;
  await env.SLIPS.put(slipKey, bytes, {
    httpMetadata: { contentType: slipType },
    customMetadata: { uploadedAt: now.toISOString() },
  });
  try {
    const order = await createOrder(env.DB, {
      productIds,
      customerName: text('name', 200),
      customerEmail: normalizeEmail(text('email', 300)),
      lang,
      txnRef,
      slipKey,
      slipBytes: bytes.byteLength,
      slipType,
      now,
    });
    return ok(c, order, 201);
  } catch (err) {
    await env.SLIPS.delete(slipKey).catch(() => undefined);
    throw err;
  }
}
