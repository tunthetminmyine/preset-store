// How money from each sale is divided between the two partners.
// Pure functions first (easy to test), then the database part.
import { newId } from '../lib/ids';

export const PARTNERS = ['partner_lightroom', 'partner_resolve'] as const;

/**
 * Split an item's net amount: the owner gets owner_share_pct %, the other partner the rest.
 * Integer Kyats only; any rounding remainder goes to the owner so the parts always add up exactly.
 */
export function splitRevenue(netMmk: number, ownerSharePct: number): { owner: number; other: number } {
  if (!Number.isInteger(netMmk) || netMmk < 0) throw new Error('netMmk must be a non-negative integer');
  if (!Number.isInteger(ownerSharePct) || ownerSharePct < 0 || ownerSharePct > 100) throw new Error('ownerSharePct must be 0–100');
  const other = Math.floor((netMmk * (100 - ownerSharePct)) / 100);
  return { owner: netMmk - other, other };
}

/**
 * Spread an order-level discount (e.g. a coupon) across items in proportion to their price,
 * using the largest-remainder method so the shares add up to exactly the discount.
 */
export function allocateDiscount(pricesMmk: number[], discountMmk: number): number[] {
  const total = pricesMmk.reduce((a, b) => a + b, 0);
  if (discountMmk < 0 || !Number.isInteger(discountMmk)) throw new Error('discount must be a non-negative integer');
  if (discountMmk > total) throw new Error('discount larger than total');
  if (discountMmk === 0 || total === 0) return pricesMmk.map(() => 0);
  const exact = pricesMmk.map((p) => (p * discountMmk) / total);
  const shares = exact.map(Math.floor);
  let left = discountMmk - shares.reduce((a, b) => a + b, 0);
  const order = exact.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left === 0) break;
    shares[i]! += 1;
    left -= 1;
  }
  return shares;
}

export interface RevenueItem {
  orderItemId: string;
  ownerPartnerId: string;
  netMmk: number;
  ruleId: string;
  ownerSharePct: number;
}

export interface RevenueRecord {
  orderItemId: string;
  partnerId: string;
  amountMmk: number;
  ruleId: string;
}

/** Revenue rows for an approved order (one per partner per item; zero amounts are skipped). */
export function buildRevenueRecords(items: RevenueItem[]): RevenueRecord[] {
  const out: RevenueRecord[] = [];
  for (const it of items) {
    const { owner, other } = splitRevenue(it.netMmk, it.ownerSharePct);
    const otherPartner = PARTNERS.find((p) => p !== it.ownerPartnerId);
    out.push({ orderItemId: it.orderItemId, partnerId: it.ownerPartnerId, amountMmk: owner, ruleId: it.ruleId });
    if (other > 0 && otherPartner) out.push({ orderItemId: it.orderItemId, partnerId: otherPartner, amountMmk: other, ruleId: it.ruleId });
  }
  return out;
}

/**
 * Statements that write revenue records for an order. Meant to run inside the same DB.batch
 * as the payment approval (services/decisions.ts). UNIQUE(order_item_id, partner_id) + "OR IGNORE" make it safe to repeat.
 */
export async function revenueStatements(
  db: D1Database,
  orderId: string,
  /** If given, rows are only written when this decision won (see payments.decision_id). */
  decisionId?: string,
): Promise<D1PreparedStatement[]> {
  const { results } = await db
    .prepare(
      `SELECT oi.id AS order_item_id, oi.owner_partner_id, oi.net_mmk, r.id AS rule_id, r.owner_share_pct, o.is_sample
         FROM order_items oi
         JOIN revenue_share_rules r ON r.id = oi.revenue_share_rule_id
         JOIN orders o ON o.id = oi.order_id
        WHERE oi.order_id = ?`,
    )
    .bind(orderId)
    .all<{ order_item_id: string; owner_partner_id: string; net_mmk: number; rule_id: string; owner_share_pct: number; is_sample: number }>();

  const isSample = results[0]?.is_sample ?? 0;
  return buildRevenueRecords(
    results.map((r) => ({ orderItemId: r.order_item_id, ownerPartnerId: r.owner_partner_id, netMmk: r.net_mmk, ruleId: r.rule_id, ownerSharePct: r.owner_share_pct })),
  ).map((rec) =>
    decisionId
      ? db
          .prepare(
            `INSERT OR IGNORE INTO revenue_records (id, order_id, order_item_id, partner_id, amount_mmk, rule_id, is_sample)
             SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM payments WHERE order_id = ? AND decision_id = ? AND status = 'approved')`,
          )
          .bind(newId('rev'), orderId, rec.orderItemId, rec.partnerId, rec.amountMmk, rec.ruleId, isSample, orderId, decisionId)
      : db
          .prepare(
            `INSERT OR IGNORE INTO revenue_records (id, order_id, order_item_id, partner_id, amount_mmk, rule_id, is_sample)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(newId('rev'), orderId, rec.orderItemId, rec.partnerId, rec.amountMmk, rec.ruleId, isSample),
  );
}

/** The rule in force at a given moment (latest effective_from that is not in the future). */
export async function currentRule(db: D1Database, at: string): Promise<{ id: string; owner_share_pct: number }> {
  const rule = await db
    .prepare(`SELECT id, owner_share_pct FROM revenue_share_rules WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1`)
    .bind(at)
    .first<{ id: string; owner_share_pct: number }>();
  if (!rule) throw new Error('No revenue share rule configured');
  return rule;
}
