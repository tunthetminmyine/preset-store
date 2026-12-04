// Approving / rejecting a payment. Safe against double taps and two partners tapping at the same moment:
// one DB.batch (= one transaction). The first statement only succeeds while the payment is still pending and
// stamps it with a fresh decision_id; every other statement only runs if that exact decision_id is stored.
import { newId } from '../lib/ids';
import { revenueStatements } from './revenue';

export const REJECT_REASONS = {
  amt: { en: 'Amount does not match', my: 'ငွေပမာဏ မကိုက်ညီပါ' },
  nrc: { en: 'Payment not received', my: 'ငွေ မဝင်ပါ' },
  dup: { en: 'Duplicate or reused slip', my: 'Slip ထပ်နေသည်' },
  oth: { en: 'Other problem — we will email you', my: 'အခြားပြဿနာ — အီးမေးလ်ဖြင့် ဆက်သွယ်ပါမည်' },
} as const;
export type RejectReason = keyof typeof REJECT_REASONS;

export function isRejectReason(v: string): v is RejectReason {
  return Object.prototype.hasOwnProperty.call(REJECT_REASONS, v);
}

export interface Decider {
  adminId: string;
  name: string;
  actor: string; // for the audit log, e.g. "telegram:123456"
}

export type DecisionResult =
  | { outcome: 'done'; status: 'approved' | 'rejected' }
  | { outcome: 'already'; status: string; byName: string | null; at: string | null }
  | { outcome: 'not_found' };

async function currentState(db: D1Database, orderId: string): Promise<DecisionResult> {
  const row = await db
    .prepare(
      `SELECT p.status, p.decided_at, a.name AS by_name FROM payments p LEFT JOIN admin_users a ON a.id = p.decided_by WHERE p.order_id = ?`,
    )
    .bind(orderId)
    .first<{ status: string; decided_at: string | null; by_name: string | null }>();
  if (!row) return { outcome: 'not_found' };
  return { outcome: 'already', status: row.status, byName: row.by_name, at: row.decided_at };
}

const WON = `EXISTS (SELECT 1 FROM payments WHERE order_id = ? AND decision_id = ?)`;

export async function approvePayment(db: D1Database, orderId: string, by: Decider, now = new Date()): Promise<DecisionResult> {
  const at = now.toISOString();
  const decisionId = newId('dec');
  const statements = [
    db
      .prepare(
        `UPDATE payments SET status = 'approved', decided_by = ?, decided_at = ?, decision_id = ?
          WHERE order_id = ? AND status = 'pending_verification'`,
      )
      .bind(by.adminId, at, decisionId, orderId),
    db
      .prepare(`UPDATE orders SET payment_status = 'approved', fulfillment_status = 'email_queued', updated_at = ? WHERE id = ? AND ${WON}`)
      .bind(at, orderId, orderId, decisionId),
    ...(await revenueStatements(db, orderId, decisionId)),
    db
      .prepare(
        `INSERT INTO email_outbox (id, kind, order_id, to_email, lang, payload_json)
         SELECT ?, 'order_approved', o.id, o.customer_email, o.lang, json_object('publicNo', o.public_no)
           FROM orders o WHERE o.id = ? AND ${WON}`,
      )
      .bind(newId('eml'), orderId, orderId, decisionId),
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, created_at)
         SELECT ?, ?, 'payment.approved', 'order', ?, json_object('by', ?), ? WHERE ${WON}`,
      )
      .bind(newId('aud'), by.actor, orderId, by.name, at, orderId, decisionId),
  ];
  const results = await db.batch(statements);
  if (results[0]?.meta.changes === 1) return { outcome: 'done', status: 'approved' };
  return currentState(db, orderId);
}

export async function rejectPayment(db: D1Database, orderId: string, reason: RejectReason, by: Decider, now = new Date()): Promise<DecisionResult> {
  const at = now.toISOString();
  const decisionId = newId('dec');
  const results = await db.batch([
    db
      .prepare(
        `UPDATE payments SET status = 'rejected', decided_by = ?, decided_at = ?, decision_id = ?, rejected_reason = ?
          WHERE order_id = ? AND status = 'pending_verification'`,
      )
      .bind(by.adminId, at, decisionId, reason, orderId),
    db.prepare(`UPDATE orders SET payment_status = 'rejected', updated_at = ? WHERE id = ? AND ${WON}`).bind(at, orderId, orderId, decisionId),
    db
      .prepare(
        `INSERT INTO email_outbox (id, kind, order_id, to_email, lang, payload_json)
         SELECT ?, 'order_rejected', o.id, o.customer_email, o.lang, json_object('publicNo', o.public_no, 'reason', ?)
           FROM orders o WHERE o.id = ? AND ${WON}`,
      )
      .bind(newId('eml'), reason, orderId, orderId, decisionId),
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, created_at)
         SELECT ?, ?, 'payment.rejected', 'order', ?, json_object('by', ?, 'reason', ?), ? WHERE ${WON}`,
      )
      .bind(newId('aud'), by.actor, orderId, by.name, reason, at, orderId, decisionId),
  ]);
  if (results[0]?.meta.changes === 1) return { outcome: 'done', status: 'rejected' };
  return currentState(db, orderId);
}
