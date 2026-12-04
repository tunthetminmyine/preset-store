// Telegram approvals: outbox sending, webhook security, approve/reject, double and simultaneous taps.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHandler } from '../src/worker/index';
import { approvePayment, rejectPayment } from '../src/worker/services/decisions';
import { createOrder } from '../src/worker/services/orders';
import { processTelegramOutbox } from '../src/worker/services/telegram';
import type { TgUpdate } from '../src/worker/services/telegram';
import { createTestEnv } from './helpers/env';
import type { TestEnv } from './helpers/env';

const CHAT = '-1001234567890';
const OWNER_TG = 111111;
const FRIEND_TG = 222222;
const STRANGER_TG = 999999;
const SECRET = 'test-webhook-secret-0123456789';

let t: TestEnv;
let env: Env;
let calls: { method: string; body: Record<string, unknown> }[] = [];
let telegramFails = false;
let nextMessageId = 500;

/** Fake Telegram API: records every call. */
const fakeTelegram = async (input: RequestInfo | URL, init?: RequestInit) => {
  const method = String(input).split('/').pop()!;
  let body: Record<string, unknown> = {};
  if (init?.body instanceof FormData) init.body.forEach((v, k) => (body[k] = typeof v === 'string' ? v : '[file]'));
  else if (typeof init?.body === 'string') body = JSON.parse(init.body);
  calls.push({ method, body });
  if (telegramFails) return new Response(JSON.stringify({ ok: false, description: 'Bad Gateway' }), { status: 502 });
  return new Response(JSON.stringify({ ok: true, result: { message_id: nextMessageId++ } }));
};

const handler = createHandler({ verifyTurnstile: async () => ({ success: true, errorCodes: [] }), telegramFetch: fakeTelegram });
const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

beforeAll(async () => {
  t = await createTestEnv({ seed: true });
  env = { ...t.env, TELEGRAM_BOT_TOKEN: '123456789:AAHtestTOKENtestTOKENtestTOKENtest12', TELEGRAM_WEBHOOK_SECRET: SECRET } as Env;
  await env.DB.batch([
    env.DB.prepare(`UPDATE settings SET value = ? WHERE key = 'telegram_chat_id'`).bind(CHAT),
    env.DB.prepare(`INSERT OR REPLACE INTO admin_users (id, email, name, role, partner_id, telegram_user_id) VALUES ('adm_owner', 'o@x.test', 'Owner', 'owner', 'partner_resolve', ?)`).bind(OWNER_TG),
    env.DB.prepare(`INSERT INTO admin_users (id, email, name, role, partner_id, telegram_user_id) VALUES ('adm_friend', 'f@x.test', 'Friend', 'partner', 'partner_lightroom', ?)`).bind(FRIEND_TG),
  ]);
});
afterAll(async () => {
  await t?.dispose();
});
beforeEach(() => {
  calls = [];
  telegramFails = false;
});

let n = 0;
async function newOrder(products = ['p_lr_dusk', 'p_dr_tealorange']) {
  const slipKey = `slips/test/${++n}.png`;
  await env.SLIPS.put(slipKey, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), { httpMetadata: { contentType: 'image/png' } });
  return createOrder(env.DB, {
    productIds: products,
    customerName: 'Aung <b>Aung</b>',
    customerEmail: 'aung@example.com',
    lang: 'en',
    txnRef: `TG-${Date.now()}-${n}`,
    slipKey,
    slipBytes: 11,
    slipType: 'image/png',
    isSample: true,
  });
}

function tap(data: string, from = OWNER_TG, chat = Number(CHAT), messageId = 777): TgUpdate {
  return { update_id: Math.floor(Math.random() * 1e9), callback_query: { id: `cb${Math.random()}`, from: { id: from }, data, message: { message_id: messageId, chat: { id: chat } } } };
}

async function webhook(update: TgUpdate, secret = SECRET) {
  const req = new Request('http://localhost/api/telegram/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify(update),
  });
  return handler.fetch!(req as Parameters<NonNullable<typeof handler.fetch>>[0], env, ctx);
}

const count = async (sql: string, ...binds: unknown[]) => (await env.DB.prepare(sql).bind(...binds).first<{ n: number }>())!.n;

describe('posting new orders to the group', () => {
  it('sends the slip photo with order details and Approve/Reject buttons, once', async () => {
    const order = await newOrder();
    const r = await processTelegramOutbox(env, fakeTelegram);
    expect(r.sent).toBeGreaterThanOrEqual(1);
    const photo = calls.find((c) => c.method === 'sendPhoto')!;
    expect(photo.body.chat_id).toBe(CHAT);
    expect(photo.body.photo).toBe('[file]');
    expect(photo.body.caption).toContain(order.publicNo);
    expect(photo.body.caption).toContain('49,000 Ks');
    expect(photo.body.caption).toContain('Aung &lt;b&gt;Aung&lt;/b&gt;'); // customer text is escaped
    expect(photo.body.reply_markup).toContain(`ap:${order.id}`);
    expect(photo.body.reply_markup).toContain(`rj:${order.id}`);
    const row = await env.DB.prepare(`SELECT status, telegram_message_id FROM telegram_outbox WHERE order_id = ?`).bind(order.id).first<{ status: string; telegram_message_id: number }>();
    expect(row?.status).toBe('sent');
    expect(row?.telegram_message_id).toBeGreaterThan(0);

    calls = [];
    await processTelegramOutbox(env, fakeTelegram);
    expect(calls.filter((c) => c.method === 'sendPhoto')).toHaveLength(0);
  });

  it('does nothing (and burns no attempts) until Telegram is configured', async () => {
    const order = await newOrder();
    const r = await processTelegramOutbox({ ...env, TELEGRAM_BOT_TOKEN: '' } as Env, fakeTelegram);
    expect(r.skipped).toBeTruthy();
    expect(await count(`SELECT attempts AS n FROM telegram_outbox WHERE order_id = ?`, order.id)).toBe(0);
    await processTelegramOutbox(env, fakeTelegram); // clean up for later tests
  });

  it('retries failures later (not immediately) and gives up after 5 attempts', async () => {
    const order = await newOrder();
    telegramFails = true;
    const t0 = Date.now();
    await processTelegramOutbox(env, fakeTelegram, new Date(t0));
    await processTelegramOutbox(env, fakeTelegram, new Date(t0 + 30_000)); // too soon: no retry
    expect(await count(`SELECT attempts AS n FROM telegram_outbox WHERE order_id = ?`, order.id)).toBe(1);
    for (let i = 1; i <= 6; i++) await processTelegramOutbox(env, fakeTelegram, new Date(t0 + i * 3 * 60_000));
    const row = await env.DB.prepare(`SELECT status, attempts, last_error FROM telegram_outbox WHERE order_id = ?`).bind(order.id).first<{ status: string; attempts: number; last_error: string }>();
    expect(row).toMatchObject({ status: 'failed', attempts: 5 });
    expect(row?.last_error).toContain('Bad Gateway');
  });
});

describe('webhook security', () => {
  it('rejects calls without the right secret header', async () => {
    expect((await webhook(tap('ap:ord_x'), 'wrong')).status).toBe(401);
    expect((await webhook(tap('ap:ord_x'), '')).status).toBe(401);
  });

  it('refuses buttons pressed by someone who is not a partner', async () => {
    const order = await newOrder();
    const res = await webhook(tap(`ap:${order.id}`, STRANGER_TG));
    expect(res.status).toBe(200);
    expect(calls.find((c) => c.method === 'answerCallbackQuery')?.body.show_alert).toBe(true);
    expect(await count(`SELECT COUNT(*) AS n FROM payments WHERE order_id = ? AND status = 'pending_verification'`, order.id)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'telegram.denied' AND actor = ?`, `telegram:${STRANGER_TG}`)).toBeGreaterThan(0);
  });

  it('refuses buttons coming from another chat', async () => {
    const order = await newOrder();
    await webhook(tap(`ap:${order.id}`, OWNER_TG, -1009999));
    expect(await count(`SELECT COUNT(*) AS n FROM payments WHERE order_id = ? AND status = 'pending_verification'`, order.id)).toBe(1);
  });

  it('ignores malformed button data', async () => {
    await webhook(tap(`ap:ord_' OR 1=1 --`));
    expect(calls.find((c) => c.method === 'answerCallbackQuery')?.body.text).toBe('Unknown button.');
  });

  it('answers /whoami with chat and user IDs (for setup)', async () => {
    await webhook({ update_id: 1, message: { message_id: 1, chat: { id: -100555, type: 'group' }, from: { id: 42 }, text: '/whoami' } });
    const sent = calls.find((c) => c.method === 'sendMessage')!;
    expect(sent.body.text).toContain('-100555');
    expect(sent.body.text).toContain('42');
  });
});

describe('approving', () => {
  it('approves: payment + order updated, revenue split written, approval email queued, message updated', async () => {
    const order = await newOrder();
    await webhook(tap(`ap:${order.id}`));
    const o = await env.DB.prepare(`SELECT payment_status, fulfillment_status FROM orders WHERE id = ?`).bind(order.id).first();
    expect(o).toEqual({ payment_status: 'approved', fulfillment_status: 'email_queued' });
    const p = await env.DB.prepare(`SELECT status, decided_by FROM payments WHERE order_id = ?`).bind(order.id).first();
    expect(p).toEqual({ status: 'approved', decided_by: 'adm_owner' });
    expect(await count(`SELECT SUM(amount_mmk) AS n FROM revenue_records WHERE order_id = ?`, order.id)).toBe(49000);
    expect(await count(`SELECT COUNT(*) AS n FROM email_outbox WHERE order_id = ? AND kind = 'order_approved'`, order.id)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id = ? AND action = 'payment.approved'`, order.id)).toBe(1);
    const edit = calls.find((c) => c.method === 'editMessageCaption')!;
    expect(edit.body.caption).toContain('Approved');
    expect(edit.body.caption).toContain('Owner');
    expect(edit.body.reply_markup).toEqual({ inline_keyboard: [] }); // buttons removed

    // The customer's status page now shows it.
    const res = await handler.fetch!(new Request(`http://localhost/api/orders/${order.id}`) as any, env, ctx);
    expect(((await res.json()) as any).data.order.paymentStatus).toBe('approved');
  });

  it('a second tap changes nothing and says who already approved', async () => {
    const order = await newOrder();
    await webhook(tap(`ap:${order.id}`, OWNER_TG));
    calls = [];
    await webhook(tap(`ap:${order.id}`, FRIEND_TG));
    expect(String(calls.find((c) => c.method === 'answerCallbackQuery')?.body.text)).toContain('Already approved by Owner');
    expect(await count(`SELECT COUNT(*) AS n FROM email_outbox WHERE order_id = ? AND kind = 'order_approved'`, order.id)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM revenue_records WHERE order_id = ?`, order.id)).toBe(2);
    expect(await count(`SELECT decided_by = 'adm_owner' AS n FROM payments WHERE order_id = ?`, order.id)).toBe(1);
  });

  it('two partners tapping Approve at the same moment: exactly one wins', async () => {
    const order = await newOrder();
    const results = await Promise.all([
      approvePayment(env.DB, order.id, { adminId: 'adm_owner', name: 'Owner', actor: 't:1' }),
      approvePayment(env.DB, order.id, { adminId: 'adm_friend', name: 'Friend', actor: 't:2' }),
      approvePayment(env.DB, order.id, { adminId: 'adm_friend', name: 'Friend', actor: 't:2' }),
    ]);
    expect(results.filter((r) => r.outcome === 'done')).toHaveLength(1);
    expect(await count(`SELECT COUNT(*) AS n FROM email_outbox WHERE order_id = ? AND kind = 'order_approved'`, order.id)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id = ? AND action = 'payment.approved'`, order.id)).toBe(1);
    expect(await count(`SELECT SUM(amount_mmk) AS n FROM revenue_records WHERE order_id = ?`, order.id)).toBe(49000);
  });

  it('Approve and Reject at the same moment: only one decision is recorded', async () => {
    const order = await newOrder();
    const [a, r] = await Promise.all([
      approvePayment(env.DB, order.id, { adminId: 'adm_owner', name: 'Owner', actor: 't:1' }),
      rejectPayment(env.DB, order.id, 'amt', { adminId: 'adm_friend', name: 'Friend', actor: 't:2' }),
    ]);
    expect([a.outcome, r.outcome].filter((x) => x === 'done')).toHaveLength(1);
    expect(await count(`SELECT COUNT(*) AS n FROM email_outbox WHERE order_id = ? AND kind IN ('order_approved', 'order_rejected')`, order.id)).toBe(1);
    const status = await env.DB.prepare(`SELECT o.payment_status AS o, p.status AS p FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.id = ?`).bind(order.id).first<{ o: string; p: string }>();
    expect(status!.o).toBe(status!.p);
    if (status!.p === 'rejected') expect(await count(`SELECT COUNT(*) AS n FROM revenue_records WHERE order_id = ?`, order.id)).toBe(0);
  });
});

describe('rejecting', () => {
  it('Reject shows reasons; choosing one rejects with that reason and queues an email', async () => {
    const order = await newOrder();
    await webhook(tap(`rj:${order.id}`));
    const kb = calls.find((c) => c.method === 'editMessageReplyMarkup')!;
    expect(JSON.stringify(kb.body.reply_markup)).toContain(`rr:amt:${order.id}`);
    expect(await count(`SELECT COUNT(*) AS n FROM payments WHERE order_id = ? AND status = 'pending_verification'`, order.id)).toBe(1); // not yet

    await webhook(tap(`bk:${order.id}`)); // "Back" restores Approve/Reject
    calls = [];
    await webhook(tap(`rr:nrc:${order.id}`, FRIEND_TG));
    const p = await env.DB.prepare(`SELECT status, rejected_reason, decided_by FROM payments WHERE order_id = ?`).bind(order.id).first();
    expect(p).toEqual({ status: 'rejected', rejected_reason: 'nrc', decided_by: 'adm_friend' });
    expect(await count(`SELECT COUNT(*) AS n FROM email_outbox WHERE order_id = ? AND kind = 'order_rejected'`, order.id)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM revenue_records WHERE order_id = ?`, order.id)).toBe(0);
    expect(String(calls.find((c) => c.method === 'editMessageCaption')?.body.caption)).toContain('Payment not received');
  });

  it('rejects unknown reason codes', async () => {
    const order = await newOrder();
    await webhook(tap(`rr:zzz:${order.id}`));
    expect(await count(`SELECT COUNT(*) AS n FROM payments WHERE order_id = ? AND status = 'pending_verification'`, order.id)).toBe(1);
  });
});
