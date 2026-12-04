// Finance reports for the dashboard. Dates are chosen in Yangon time (UTC+06:30) and stored in UTC.

export const YANGON_OFFSET = '+06:30';

/** 'YYYY-MM-DD' (Yangon) → UTC ISO range [from, to). `to` is inclusive as a day. */
export function yangonRange(from: string, to: string): { fromIso: string; toIso: string } {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(from) || !day.test(to)) throw new Error('bad date');
  const fromIso = new Date(`${from}T00:00:00${YANGON_OFFSET}`).toISOString();
  const end = new Date(`${to}T00:00:00${YANGON_OFFSET}`);
  end.setUTCDate(end.getUTCDate() + 1);
  if (Number.isNaN(end.getTime()) || fromIso >= end.toISOString()) throw new Error('bad range');
  return { fromIso, toIso: end.toISOString() };
}

/** Today's date in Yangon as 'YYYY-MM-DD'. */
export function yangonToday(now = new Date()): string {
  return new Date(now.getTime() + 390 * 60 * 1000).toISOString().slice(0, 10);
}

export interface PartnerSummary {
  partnerId: string;
  name: string;
  revenueMmk: number;
  expensesPaidMmk: number;
  expenseShareMmk: number;
  /** revenue − share of expenses */
  profitMmk: number;
  /** expenses this partner paid − their share (positive = the other partner owes them) */
  expenseBalanceMmk: number;
}

export interface Report {
  from: string;
  to: string;
  includeSamples: boolean;
  orders: { approved: number; pending: number; rejected: number; salesMmk: number };
  partners: PartnerSummary[];
  products: { productId: string; name: string; ownerPartnerId: string; sold: number; netMmk: number }[];
  expenses: { id: string; spentOn: string; description: string; amountMmk: number; paidByPartnerId: string; split: 'equal' | 'payer_only' }[];
}

export async function buildReport(db: D1Database, from: string, to: string, includeSamples: boolean): Promise<Report> {
  const { fromIso, toIso } = yangonRange(from, to);
  const s = includeSamples ? 1 : 0;
  const [orders, revenue, products, expenses, partners] = await db.batch([
    db
      .prepare(
        `SELECT payment_status AS status, COUNT(*) AS n, COALESCE(SUM(total_mmk), 0) AS total FROM orders
          WHERE created_at >= ? AND created_at < ? AND (is_sample = 0 OR ?) GROUP BY payment_status`,
      )
      .bind(fromIso, toIso, s),
    db
      .prepare(
        `SELECT partner_id, COALESCE(SUM(amount_mmk), 0) AS total FROM revenue_records
          WHERE created_at >= ? AND created_at < ? AND (is_sample = 0 OR ?) GROUP BY partner_id`,
      )
      .bind(fromIso, toIso, s),
    db
      .prepare(
        `SELECT oi.product_id, oi.product_name, oi.owner_partner_id, COUNT(*) AS sold, SUM(oi.net_mmk) AS net
           FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN payments p ON p.order_id = o.id
          WHERE o.payment_status = 'approved' AND p.decided_at >= ? AND p.decided_at < ? AND (o.is_sample = 0 OR ?)
          GROUP BY oi.product_id ORDER BY net DESC`,
      )
      .bind(fromIso, toIso, s),
    db
      .prepare(
        `SELECT id, spent_on, description, amount_mmk, paid_by_partner_id, split FROM expenses
          WHERE spent_on >= ? AND spent_on <= ? AND (is_sample = 0 OR ?) ORDER BY spent_on, created_at`,
      )
      .bind(from, to, s),
    db.prepare(`SELECT id, name FROM partners ORDER BY id`),
  ]);

  const counts = { approved: 0, pending: 0, rejected: 0, salesMmk: 0 };
  for (const r of (orders?.results ?? []) as { status: string; n: number; total: number }[]) {
    if (r.status === 'approved') {
      counts.approved = r.n;
      counts.salesMmk = r.total;
    } else if (r.status === 'pending_verification') counts.pending = r.n;
    else if (r.status === 'rejected') counts.rejected = r.n;
  }

  const partnerRows = (partners?.results ?? []) as { id: string; name: string }[];
  const rev = new Map(((revenue?.results ?? []) as { partner_id: string; total: number }[]).map((r) => [r.partner_id, r.total]));
  const exp = ((expenses?.results ?? []) as { id: string; spent_on: string; description: string; amount_mmk: number; paid_by_partner_id: string; split: 'equal' | 'payer_only' }[]).map(
    (e) => ({ id: e.id, spentOn: e.spent_on, description: e.description, amountMmk: e.amount_mmk, paidByPartnerId: e.paid_by_partner_id, split: e.split }),
  );

  const n = Math.max(partnerRows.length, 1);
  const summaries: PartnerSummary[] = partnerRows.map((p) => {
    let paid = 0;
    let share = 0;
    for (const e of exp) {
      if (e.paidByPartnerId === p.id) paid += e.amountMmk;
      if (e.split === 'payer_only') {
        if (e.paidByPartnerId === p.id) share += e.amountMmk;
      } else {
        // Equal split; the payer absorbs the rounding remainder.
        const each = Math.floor(e.amountMmk / n);
        share += e.paidByPartnerId === p.id ? e.amountMmk - each * (n - 1) : each;
      }
    }
    const revenueMmk = rev.get(p.id) ?? 0;
    return { partnerId: p.id, name: p.name, revenueMmk, expensesPaidMmk: paid, expenseShareMmk: share, profitMmk: revenueMmk - share, expenseBalanceMmk: paid - share };
  });

  return {
    from,
    to,
    includeSamples,
    orders: counts,
    partners: summaries,
    products: ((products?.results ?? []) as { product_id: string; product_name: string; owner_partner_id: string; sold: number; net: number }[]).map((r) => ({
      productId: r.product_id,
      name: r.product_name,
      ownerPartnerId: r.owner_partner_id,
      sold: r.sold,
      netMmk: r.net,
    })),
    expenses: exp,
  };
}

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  // Stop spreadsheet formula injection (a customer name like "=HYPERLINK(...)").
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: unknown[][]): string {
  // BOM so Excel opens Burmese text as UTF-8.
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** One row per order item, for accounting in Excel / Google Sheets. */
export async function ordersCsv(db: D1Database, from: string, to: string, includeSamples: boolean): Promise<string> {
  const { fromIso, toIso } = yangonRange(from, to);
  const { results } = await db
    .prepare(
      `SELECT o.public_no, o.created_at, o.payment_status, o.customer_name, o.customer_email, p.txn_ref, p.decided_at,
              oi.product_name, oi.owner_partner_id, oi.list_price_mmk, oi.unit_price_mmk, oi.discount_mmk, oi.net_mmk,
              (SELECT group_concat(partner_id || ':' || amount_mmk, ' ') FROM revenue_records r WHERE r.order_item_id = oi.id) AS split,
              o.is_sample
         FROM orders o JOIN payments p ON p.order_id = o.id JOIN order_items oi ON oi.order_id = o.id
        WHERE o.created_at >= ? AND o.created_at < ? AND (o.is_sample = 0 OR ?)
        ORDER BY o.created_at, oi.rowid`,
    )
    .bind(fromIso, toIso, includeSamples ? 1 : 0)
    .all<Record<string, string | number | null>>();
  const header = ['Order', 'Created (UTC)', 'Status', 'Customer', 'Email', 'KBZPay ref', 'Decided (UTC)', 'Product', 'Owner', 'List MMK', 'Price MMK', 'Discount MMK', 'Net MMK', 'Revenue split', 'Sample'];
  return toCsv([
    header,
    ...results.map((r) => [
      r.public_no, r.created_at, r.payment_status, r.customer_name, r.customer_email, r.txn_ref, r.decided_at,
      r.product_name, r.owner_partner_id, r.list_price_mmk, r.unit_price_mmk, r.discount_mmk, r.net_mmk, r.split ?? '', r.is_sample ? 'yes' : '',
    ]),
  ]);
}
