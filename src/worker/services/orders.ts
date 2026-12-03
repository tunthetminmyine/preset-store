// Creating orders and reading their public status.
// createOrder is called by POST /api/orders (src/worker/routes/orders.ts) after Turnstile, rate limit and slip checks.
import type { FulfillmentStatus, Lang, PaymentStatus } from '../../shared/types';
import { ApiError } from '../lib/http';
import { formatOrderNo, newId } from '../lib/ids';
import { allocateDiscount, currentRule } from './revenue';
import { quoteCart } from './quote';

export interface NewOrderInput {
  productIds: string[];
  customerName: string;
  customerEmail: string; // already trimmed + lower-cased by the validator
  lang: Lang;
  txnRef: string;
  slipKey: string | null;
  slipBytes?: number;
  slipType?: 'image/jpeg' | 'image/png' | 'image/webp' | null;
  isSample?: boolean;
  now?: Date; // for tests
}

export interface CreatedOrder {
  id: string;
  publicNo: string;
  totalMmk: number;
}

function isUniqueViolation(err: unknown, column: string): boolean {
  const msg = err instanceof Error ? `${err.message} ${String((err as { cause?: unknown }).cause ?? '')}` : String(err);
  return /UNIQUE constraint failed/i.test(msg) && msg.includes(column);
}

/** True if a KBZPay transaction ID has already been used (case-insensitive). */
export async function isTxnRefUsed(db: D1Database, txnRef: string): Promise<boolean> {
  return !!(await db.prepare(`SELECT 1 FROM payments WHERE txn_ref = ? COLLATE NOCASE`).bind(txnRef.trim()).first());
}

export async function createOrder(db: D1Database, input: NewOrderInput): Promise<CreatedOrder> {
  const now = (input.now ?? new Date()).toISOString();
  const txnRef = input.txnRef.trim();

  // 1. Prices come from the database, never from the browser.
  const quote = await quoteCart(db, input.productIds);

  // 2. One KBZPay transaction can pay for one order only (also enforced by a UNIQUE index).
  if (await isTxnRefUsed(db, txnRef)) throw new ApiError(409, 'TXN_REF_USED', 'This transaction ID has already been used for another order.');

  // 3. Revenue rule in force now is copied onto each item.
  const rule = await currentRule(db, now);

  // 4. Next human-readable order number (gaps are fine if a later step fails).
  const counter = await db
    .prepare(`UPDATE counters SET value = value + 1 WHERE name = 'order_no' RETURNING value`)
    .first<{ value: number }>();
  if (!counter) throw new Error('order_no counter missing');

  const orderId = newId('ord');
  const publicNo = formatOrderNo(counter.value);
  const isSample = input.isSample ? 1 : 0;
  const couponDiscount = 0; // coupons arrive in Phase 7
  const shares = allocateDiscount(quote.lines.map((l) => l.unitPriceMmk), couponDiscount);
  const subtotal = quote.lines.reduce((s, l) => s + l.unitPriceMmk, 0);
  const total = subtotal - couponDiscount;

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO orders (id, public_no, customer_name, customer_email, lang, subtotal_mmk, discount_mmk, total_mmk, is_sample, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(orderId, publicNo, input.customerName.trim(), input.customerEmail, input.lang, subtotal, couponDiscount, total, isSample, now, now),
    ...quote.lines.map((l, i) =>
      db
        .prepare(
          `INSERT INTO order_items (id, order_id, product_id, product_name, owner_partner_id, list_price_mmk, unit_price_mmk, discount_mmk, net_mmk, revenue_share_rule_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(newId('itm'), orderId, l.productId, l.nameEn, l.ownerPartnerId, l.listPriceMmk, l.unitPriceMmk, shares[i]!, l.unitPriceMmk - shares[i]!, rule.id),
    ),
    db
      .prepare(`INSERT INTO payments (id, order_id, txn_ref, amount_mmk, slip_key, slip_bytes, slip_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(newId('pay'), orderId, txnRef, total, input.slipKey, input.slipBytes ?? 0, input.slipType ?? null, now),
    db
      .prepare(`INSERT INTO email_outbox (id, kind, order_id, to_email, lang, payload_json) VALUES (?, 'order_received', ?, ?, ?, ?)`)
      .bind(newId('eml'), orderId, input.customerEmail, input.lang, JSON.stringify({ publicNo })),
    db
      .prepare(`INSERT INTO telegram_outbox (id, kind, order_id, payload_json) VALUES (?, 'new_order', ?, ?)`)
      .bind(newId('tgm'), orderId, JSON.stringify({ publicNo, totalMmk: total })),
    db
      .prepare(`INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, created_at) VALUES (?, 'customer', 'order.created', 'order', ?, ?, ?)`)
      .bind(newId('aud'), orderId, JSON.stringify({ publicNo, totalMmk: total, items: quote.lines.length }), now),
  ];

  // 5. All-or-nothing: D1 runs a batch as one transaction.
  try {
    await db.batch(statements);
  } catch (err) {
    if (isUniqueViolation(err, 'txn_ref')) {
      throw new ApiError(409, 'TXN_REF_USED', 'This transaction ID has already been used for another order.');
    }
    throw err;
  }
  return { id: orderId, publicNo, totalMmk: total };
}

export interface PublicOrder {
  publicNo: string;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  emailMasked: string;
  totalMmk: number;
  createdAt: string;
  items: { productId: string; name: string; priceMmk: number }[];
}

/** "aung.aung@gmail.com" → "au•••@gmail.com" (the status page is reachable by anyone with the link). */
export function maskEmail(email: string): string {
  const [user = '', domain = ''] = email.split('@');
  return `${user.slice(0, Math.min(2, user.length))}•••@${domain}`;
}

export async function getPublicOrder(db: D1Database, id: string): Promise<PublicOrder | null> {
  const [orderRes, itemsRes] = await db.batch([
    db.prepare(`SELECT public_no, payment_status, fulfillment_status, customer_email, total_mmk, created_at FROM orders WHERE id = ?`).bind(id),
    db.prepare(`SELECT product_id, product_name, net_mmk FROM order_items WHERE order_id = ? ORDER BY rowid`).bind(id),
  ]);
  const order = orderRes?.results[0] as
    | { public_no: string; payment_status: PaymentStatus; fulfillment_status: FulfillmentStatus; customer_email: string; total_mmk: number; created_at: string }
    | undefined;
  if (!order) return null;
  return {
    publicNo: order.public_no,
    paymentStatus: order.payment_status,
    fulfillmentStatus: order.fulfillment_status,
    emailMasked: maskEmail(order.customer_email),
    totalMmk: order.total_mmk,
    createdAt: order.created_at,
    items: ((itemsRes?.results ?? []) as { product_id: string; product_name: string; net_mmk: number }[]).map((r) => ({
      productId: r.product_id,
      name: r.product_name,
      priceMmk: r.net_mmk,
    })),
  };
}
