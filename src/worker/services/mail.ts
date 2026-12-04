// Email delivery, "pull" model: Google Apps Script (running as hello@taggerth.com) asks for jobs every minute,
// sends them with MailApp, then reports back. Requests are signed with HMAC-SHA256 and can't be replayed.
import { hmacSha256Hex, timingSafeEqual } from '../lib/crypto';
import { newId } from '../lib/ids';
import { downloadLimits, issueDownloadToken } from './downloads';
import { isRejectReason } from './decisions';
import { orderApprovedEmail, orderReceivedEmail, orderRejectedEmail } from './email-templates';
import type { EmailOrder, RenderedEmail } from './email-templates';

export const MAIL_MAX_ATTEMPTS = 3;
const LEASE_MS = 5 * 60 * 1000;
const MAX_SKEW_S = 300;

// ───────────────────────── Request signing ─────────────────────────

/** The exact text that is signed: METHOD \n PATH \n TIMESTAMP \n NONCE \n BODY */
export function signingString(method: string, path: string, timestamp: string, nonce: string, body: string): string {
  return `${method.toUpperCase()}\n${path}\n${timestamp}\n${nonce}\n${body}`;
}

export type AuthResult = { ok: true } | { ok: false; reason: string };

export async function verifyMailRequest(
  db: D1Database,
  secret: string,
  req: { method: string; path: string; timestamp: string | null; nonce: string | null; signature: string | null; body: string },
  now = new Date(),
): Promise<AuthResult> {
  if (!secret || secret.length < 32) return { ok: false, reason: 'server not configured' };
  const { timestamp, nonce, signature } = req;
  if (!timestamp || !nonce || !signature) return { ok: false, reason: 'missing headers' };
  if (!/^\d{10}$/.test(timestamp) || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(signature)) {
    return { ok: false, reason: 'bad headers' };
  }
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > MAX_SKEW_S) return { ok: false, reason: 'clock skew' };
  const expected = await hmacSha256Hex(secret, signingString(req.method, req.path, timestamp, nonce, req.body));
  if (!timingSafeEqual(expected, signature)) return { ok: false, reason: 'bad signature' };
  // Each nonce works once.
  const ins = await db.prepare(`INSERT OR IGNORE INTO mail_nonces (nonce, created_at) VALUES (?, ?)`).bind(nonce, now.toISOString()).run();
  if (ins.meta.changes !== 1) return { ok: false, reason: 'replayed' };
  return { ok: true };
}

// ───────────────────────── Claim & render ─────────────────────────

export interface MailJob {
  id: string;
  to: string;
  subject: string;
  body: string; // plain text
  htmlBody: string;
  name: string; // sender display name
  replyTo: string;
}

async function loadEmailOrder(db: D1Database, orderId: string, siteUrl: string): Promise<EmailOrder | null> {
  const [o, items] = await db.batch([
    db.prepare(`SELECT id, public_no, customer_name, lang, total_mmk FROM orders WHERE id = ?`).bind(orderId),
    db.prepare(`SELECT product_name, net_mmk FROM order_items WHERE order_id = ? ORDER BY rowid`).bind(orderId),
  ]);
  const order = o?.results[0] as { id: string; public_no: string; customer_name: string; lang: 'en' | 'my'; total_mmk: number } | undefined;
  if (!order) return null;
  return {
    publicNo: order.public_no,
    customerName: order.customer_name,
    lang: order.lang,
    totalMmk: order.total_mmk,
    items: ((items?.results ?? []) as { product_name: string; net_mmk: number }[]).map((i) => ({ name: i.product_name, priceMmk: i.net_mmk })),
    statusUrl: `${siteUrl}/order/${order.id}`,
  };
}

async function render(env: Env, row: { id: string; kind: string; order_id: string | null; payload_json: string }, now: Date): Promise<RenderedEmail> {
  if (!row.order_id) throw new Error('email without order');
  const siteUrl = (env.SITE_URL || 'https://preset.taggerth.com').replace(/\/+$/, '');
  const order = await loadEmailOrder(env.DB, row.order_id, siteUrl);
  if (!order) throw new Error('order not found');
  switch (row.kind) {
    case 'order_received':
      return orderReceivedEmail(order);
    case 'order_approved':
    case 'links_resent': {
      // A fresh link each time we (re)send: older links stop working, so only the newest email's link is valid.
      const { id, token, expiresAt } = await issueDownloadToken(env.DB, row.order_id, now);
      await env.DB.prepare(`UPDATE email_outbox SET download_token_id = ? WHERE id = ?`).bind(id, row.id).run();
      const { maxPerFile } = await downloadLimits(env.DB);
      return orderApprovedEmail(order, `${siteUrl}/download/${token}`, expiresAt, maxPerFile);
    }
    case 'order_rejected': {
      const payload = JSON.parse(row.payload_json || '{}') as { reason?: string };
      return orderRejectedEmail(order, payload.reason && isRejectReason(payload.reason) ? payload.reason : null);
    }
    default:
      throw new Error(`unknown email kind ${row.kind}`);
  }
}

/**
 * Hand out up to `limit` emails. A job stays "claimed" for 5 minutes; if Apps Script never reports back,
 * it becomes available again. Each claim counts as an attempt.
 */
export async function claimMailJobs(env: Env, limit: number, now = new Date()): Promise<MailJob[]> {
  const nowIso = now.toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id, kind, order_id, to_email, payload_json FROM email_outbox
      WHERE attempts < ? AND (status = 'pending' OR (status = 'claimed' AND lease_until < ?))
      ORDER BY created_at LIMIT ?`,
  )
    .bind(MAIL_MAX_ATTEMPTS, nowIso, Math.min(Math.max(limit, 1), 20))
    .all<{ id: string; kind: string; order_id: string | null; to_email: string; payload_json: string }>();

  const jobs: MailJob[] = [];
  const lease = new Date(now.getTime() + LEASE_MS).toISOString();
  for (const row of results) {
    const claim = await env.DB.prepare(
      `UPDATE email_outbox SET status = 'claimed', attempts = attempts + 1, lease_until = ?
        WHERE id = ? AND attempts < ? AND (status = 'pending' OR (status = 'claimed' AND lease_until < ?))`,
    )
      .bind(lease, row.id, MAIL_MAX_ATTEMPTS, nowIso)
      .run();
    if (claim.meta.changes !== 1) continue; // someone else got it
    try {
      const mail = await render(env, row, now);
      jobs.push({ id: row.id, to: row.to_email, subject: mail.subject, body: mail.text, htmlBody: mail.html, name: 'Preset Store', replyTo: 'hello@taggerth.com' });
    } catch (err) {
      await failJob(env, row.id, err instanceof Error ? err.message : String(err));
    }
  }
  return jobs;
}

// ───────────────────────── Acknowledge ─────────────────────────

async function failJob(env: Env, id: string, error: string): Promise<void> {
  const row = await env.DB.prepare(
    `UPDATE email_outbox SET last_error = ?, lease_until = NULL,
            status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'pending' END
      WHERE id = ? AND status = 'claimed' RETURNING status, kind, order_id, to_email`,
  )
    .bind(error.slice(0, 500), MAIL_MAX_ATTEMPTS, id)
    .first<{ status: string; kind: string; order_id: string | null; to_email: string }>();
  if (row?.status === 'failed') {
    // Tell the partners on Telegram so someone can resend from the dashboard.
    const pub = row.order_id ? await env.DB.prepare(`SELECT public_no FROM orders WHERE id = ?`).bind(row.order_id).first<{ public_no: string }>() : null;
    await env.DB.prepare(`INSERT INTO telegram_outbox (id, kind, order_id, payload_json) VALUES (?, 'alert', ?, ?)`)
      .bind(
        newId('tgm'),
        row.order_id,
        JSON.stringify({ text: `⚠️ Email failed 3 times: ${row.kind} for ${pub?.public_no ?? '?'} to ${row.to_email}\nError: ${error.slice(0, 200)}` }),
      )
      .run();
  }
}

export interface AckItem {
  id: string;
  status: 'sent' | 'failed';
  error?: string;
}

export async function ackMailJobs(env: Env, items: AckItem[], now = new Date()): Promise<{ updated: number }> {
  let updated = 0;
  for (const it of items.slice(0, 50)) {
    if (it.status === 'sent') {
      const row = await env.DB.prepare(
        `UPDATE email_outbox SET status = 'sent', sent_at = ?, lease_until = NULL, last_error = NULL
          WHERE id = ? AND status = 'claimed' RETURNING kind, order_id`,
      )
        .bind(now.toISOString(), it.id)
        .first<{ kind: string; order_id: string | null }>();
      if (!row) continue;
      updated++;
      if ((row.kind === 'order_approved' || row.kind === 'links_resent') && row.order_id) {
        await env.DB.batch([
          env.DB.prepare(`UPDATE orders SET fulfillment_status = 'email_sent', updated_at = ? WHERE id = ?`).bind(now.toISOString(), row.order_id),
          env.DB.prepare(
            `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, created_at) VALUES (?, 'apps-script', 'email.sent', 'order', ?, ?, ?)`,
          ).bind(newId('aud'), row.order_id, JSON.stringify({ kind: row.kind }), now.toISOString()),
        ]);
      }
    } else {
      await failJob(env, it.id, it.error || 'send failed');
      updated++;
    }
  }
  return { updated };
}
