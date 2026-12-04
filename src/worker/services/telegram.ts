// Telegram: posting new orders to the partners' private group, and handling Approve / Reject taps.
import { formatMmk } from '../../shared/pricing';
import { newId } from '../lib/ids';
import { esc, TelegramClient } from '../lib/telegram';
import type { Fetcher, InlineKeyboard } from '../lib/telegram';
import { approvePayment, isRejectReason, REJECT_REASONS, rejectPayment } from './decisions';
import type { DecisionResult } from './decisions';

const MAX_ATTEMPTS = 5;
/** Don't retry a message we started sending less than this long ago (avoids double posts from cron + instant send). */
const RETRY_AFTER_MS = 2 * 60 * 1000;

export async function getTelegramChatId(db: D1Database): Promise<string> {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = 'telegram_chat_id'`).first<{ value: string }>();
  return row?.value ?? '';
}

function yangonTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Yangon', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

const PARTNER_LABEL: Record<string, string> = { partner_lightroom: 'LR', partner_resolve: 'DR' };

interface OrderForMessage {
  id: string;
  public_no: string;
  customer_name: string;
  customer_email: string;
  total_mmk: number;
  created_at: string;
  is_sample: number;
  txn_ref: string;
  slip_key: string | null;
  slip_type: string | null;
  payment_status: string;
  decided_at: string | null;
  by_name: string | null;
  rejected_reason: string | null;
}

async function loadOrder(db: D1Database, orderId: string) {
  const [o, items] = await db.batch([
    db
      .prepare(
        `SELECT o.id, o.public_no, o.customer_name, o.customer_email, o.total_mmk, o.created_at, o.is_sample,
                p.txn_ref, p.slip_key, p.slip_type, p.status AS payment_status, p.decided_at, p.rejected_reason, a.name AS by_name
           FROM orders o JOIN payments p ON p.order_id = o.id LEFT JOIN admin_users a ON a.id = p.decided_by
          WHERE o.id = ?`,
      )
      .bind(orderId),
    db.prepare(`SELECT product_name, owner_partner_id, net_mmk FROM order_items WHERE order_id = ? ORDER BY rowid`).bind(orderId),
  ]);
  const order = o?.results[0] as OrderForMessage | undefined;
  return order ? { order, items: (items?.results ?? []) as { product_name: string; owner_partner_id: string; net_mmk: number }[] } : null;
}

export function orderCaption(order: OrderForMessage, items: { product_name: string; owner_partner_id: string; net_mmk: number }[]): string {
  const lines = [
    `${order.is_sample ? '🧪 <b>TEST</b> · ' : ''}🛒 <b>${esc(order.public_no)}</b> · <b>${formatMmk(order.total_mmk)}</b>`,
    '',
    ...items.map((i) => `• ${esc(i.product_name)} — ${formatMmk(i.net_mmk)} <i>(${PARTNER_LABEL[i.owner_partner_id] ?? i.owner_partner_id})</i>`),
    '',
    `👤 ${esc(order.customer_name)}`,
    `✉️ ${esc(order.customer_email)}`,
    `🧾 Txn ID: <code>${esc(order.txn_ref)}</code>`,
    `🕒 ${yangonTime(order.created_at)} (Yangon)`,
  ];
  if (order.payment_status === 'approved') {
    lines.push('', `✅ <b>Approved</b> by ${esc(order.by_name ?? '?')} · ${order.decided_at ? yangonTime(order.decided_at) : ''}`);
  } else if (order.payment_status === 'rejected') {
    const reason = order.rejected_reason && isRejectReason(order.rejected_reason) ? REJECT_REASONS[order.rejected_reason].en : order.rejected_reason ?? '';
    lines.push('', `❌ <b>Rejected</b> by ${esc(order.by_name ?? '?')} · ${order.decided_at ? yangonTime(order.decided_at) : ''}`, `Reason: ${esc(reason)}`);
  } else {
    lines.push('', 'KBZPay မှာ ငွေဝင်/မဝင် စစ်ပြီးမှ နှိပ်ပါ · Check KBZPay history first.');
  }
  return lines.join('\n');
}

export function decisionKeyboard(orderId: string): InlineKeyboard {
  return [[{ text: '✅ Approve · အတည်ပြု', callback_data: `ap:${orderId}` }, { text: '❌ Reject · ပယ်', callback_data: `rj:${orderId}` }]];
}

function reasonKeyboard(orderId: string): InlineKeyboard {
  return [
    ...Object.entries(REJECT_REASONS).map(([code, r]) => [{ text: `${r.my} · ${r.en}`, callback_data: `rr:${code}:${orderId}` }]),
    [{ text: '↩️ Back · နောက်သို့', callback_data: `bk:${orderId}` }],
  ];
}

/** Send pending Telegram outbox rows (new orders). Safe to call from several places at once. */
export async function processTelegramOutbox(env: Env, fetcher?: Fetcher, now = new Date()): Promise<{ sent: number; failed: number; skipped?: string }> {
  const tg = new TelegramClient(env.TELEGRAM_BOT_TOKEN ?? '', fetcher);
  const chatId = await getTelegramChatId(env.DB);
  if (!tg.configured || !chatId) return { sent: 0, failed: 0, skipped: 'telegram not configured' };

  const retryBefore = new Date(now.getTime() - RETRY_AFTER_MS).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id, kind, order_id, payload_json FROM telegram_outbox
      WHERE status = 'pending' AND attempts < ? AND (last_attempt_at IS NULL OR last_attempt_at < ?)
      ORDER BY created_at LIMIT 5`,
  )
    .bind(MAX_ATTEMPTS, retryBefore)
    .all<{ id: string; kind: string; order_id: string | null; payload_json: string }>();

  let sent = 0;
  let failed = 0;
  for (const row of results) {
    // Claim the row: only one sender wins.
    const claim = await env.DB.prepare(
      `UPDATE telegram_outbox SET attempts = attempts + 1, last_attempt_at = ?
        WHERE id = ? AND status = 'pending' AND (last_attempt_at IS NULL OR last_attempt_at < ?)`,
    )
      .bind(now.toISOString(), row.id, retryBefore)
      .run();
    if (claim.meta.changes !== 1) continue;
    try {
      let messageId: number;
      if (row.kind === 'new_order' && row.order_id) {
        const data = await loadOrder(env.DB, row.order_id);
        if (!data) throw new Error('order not found');
        const caption = orderCaption(data.order, data.items);
        const keyboard = data.order.payment_status === 'pending_verification' ? decisionKeyboard(data.order.id) : [];
        const slip = data.order.slip_key ? await env.SLIPS.get(data.order.slip_key) : null;
        if (slip) {
          const blob = new Blob([await slip.arrayBuffer()], { type: data.order.slip_type ?? 'image/jpeg' });
          messageId = (await tg.sendPhoto(chatId, blob, `${data.order.public_no}.${(data.order.slip_type ?? 'image/jpeg').split('/')[1]}`, caption, keyboard)).message_id;
        } else {
          messageId = (await tg.sendMessage(chatId, `${caption}\n\n⚠️ Slip image missing`, keyboard)).message_id;
        }
      } else {
        const payload = JSON.parse(row.payload_json || '{}') as { text?: string };
        messageId = (await tg.sendMessage(chatId, esc(payload.text ?? '(alert)'))).message_id;
      }
      await env.DB.prepare(`UPDATE telegram_outbox SET status = 'sent', sent_at = ?, telegram_message_id = ?, last_error = NULL WHERE id = ?`)
        .bind(now.toISOString(), messageId, row.id)
        .run();
      sent++;
    } catch (err) {
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      await env.DB.prepare(
        `UPDATE telegram_outbox SET last_error = ?, status = CASE WHEN attempts >= ? THEN 'failed' ELSE status END WHERE id = ?`,
      )
        .bind(msg.slice(0, 500), MAX_ATTEMPTS, row.id)
        .run();
      console.error('Telegram send failed', row.id, msg);
    }
  }
  return { sent, failed };
}

// ───────────────────────── Webhook (button taps and commands) ─────────────────────────

export interface TgUpdate {
  update_id: number;
  message?: { message_id: number; chat: { id: number; type: string; title?: string }; from?: { id: number; first_name?: string }; text?: string };
  callback_query?: {
    id: string;
    from: { id: number; first_name?: string; username?: string };
    data?: string;
    message?: { message_id: number; chat: { id: number } };
  };
}

async function findAdmin(db: D1Database, telegramUserId: number) {
  return db
    .prepare(`SELECT id, name FROM admin_users WHERE telegram_user_id = ? AND is_active = 1 AND role IN ('owner', 'partner')`)
    .bind(telegramUserId)
    .first<{ id: string; name: string }>();
}

function describeAlready(r: DecisionResult): string {
  if (r.outcome !== 'already') return 'Order not found.';
  const who = r.byName ? ` by ${r.byName}` : '';
  if (r.status === 'approved') return `Already approved${who}. · အတည်ပြုပြီးသား`;
  if (r.status === 'rejected') return `Already rejected${who}. · ပယ်ပြီးသား`;
  return 'Already processed.';
}

export async function handleTelegramUpdate(env: Env, update: TgUpdate, fetcher?: Fetcher): Promise<void> {
  const tg = new TelegramClient(env.TELEGRAM_BOT_TOKEN ?? '', fetcher);
  const chatId = await getTelegramChatId(env.DB);

  // /whoami — helps setup: shows this chat's ID and your Telegram user ID.
  const text = update.message?.text?.trim() ?? '';
  if (update.message && /^\/(whoami|register)(@\w+)?$/.test(text)) {
    const m = update.message;
    await tg.sendMessage(m.chat.id, `chat_id: <code>${m.chat.id}</code>\nuser_id: <code>${m.from?.id ?? '?'}</code>`);
    return;
  }

  const cq = update.callback_query;
  if (!cq?.data || !cq.message) return;

  // Only buttons in OUR group, pressed by an allowed partner, are accepted.
  if (!chatId || String(cq.message.chat.id) !== chatId) {
    await tg.answerCallback(cq.id, 'Not allowed here.', true);
    return;
  }
  const admin = await findAdmin(env.DB, cq.from.id);
  if (!admin) {
    await tg.answerCallback(cq.id, 'You are not allowed to approve orders. · ခွင့်မရှိပါ', true);
    await env.DB.prepare(
      `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json) VALUES (?, ?, 'telegram.denied', 'telegram', ?, ?)`,
    )
      .bind(newId('aud'), `telegram:${cq.from.id}`, String(cq.from.id), JSON.stringify({ data: cq.data.slice(0, 64) }))
      .run();
    return;
  }

  const [action, a2, a3] = cq.data.split(':');
  const orderId = action === 'rr' ? a3 : a2;
  if (!orderId || !/^ord_[0-9a-z]{26}$/.test(orderId)) {
    await tg.answerCallback(cq.id, 'Unknown button.');
    return;
  }
  const msg = { chat: cq.message.chat.id, id: cq.message.message_id };
  const decider = { adminId: admin.id, name: admin.name, actor: `telegram:${cq.from.id}` };

  const refreshCaption = async () => {
    const data = await loadOrder(env.DB, orderId);
    if (data) await tg.editCaption(msg.chat, msg.id, orderCaption(data.order, data.items), data.order.payment_status === 'pending_verification' ? decisionKeyboard(orderId) : []);
  };

  switch (action) {
    case 'ap': {
      const r = await approvePayment(env.DB, orderId, decider);
      await tg.answerCallback(cq.id, r.outcome === 'done' ? 'Approved ✅ · download email queued' : describeAlready(r), r.outcome !== 'done');
      await refreshCaption();
      return;
    }
    case 'rj': {
      await tg.editKeyboard(msg.chat, msg.id, reasonKeyboard(orderId));
      await tg.answerCallback(cq.id, 'Choose a reason · အကြောင်းရင်း ရွေးပါ');
      return;
    }
    case 'bk': {
      await tg.editKeyboard(msg.chat, msg.id, decisionKeyboard(orderId));
      await tg.answerCallback(cq.id, '↩️');
      return;
    }
    case 'rr': {
      if (!a2 || !isRejectReason(a2)) {
        await tg.answerCallback(cq.id, 'Unknown reason.');
        return;
      }
      const r = await rejectPayment(env.DB, orderId, a2, decider);
      await tg.answerCallback(cq.id, r.outcome === 'done' ? 'Rejected ❌ · customer will be emailed' : describeAlready(r), r.outcome !== 'done');
      await refreshCaption();
      return;
    }
    default:
      await tg.answerCallback(cq.id, 'Unknown button.');
  }
}
