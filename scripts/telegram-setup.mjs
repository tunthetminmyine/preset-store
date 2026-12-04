// Connect your Telegram bot + private group to the LOCAL site.
// 1. Put the token from @BotFather in .dev.vars  (TELEGRAM_BOT_TOKEN=...)
// 2. In your private group, each partner who may approve orders sends:  /register
// 3. Run:  npm run telegram:setup        (PowerShell: npm.cmd run telegram:setup)
// It finds the group and the people who sent /register, and saves them as approvers.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

function readDevVars() {
  const vars = {};
  for (const line of readFileSync('.dev.vars', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) vars[m[1]] = m[2];
  }
  return vars;
}

const token = readDevVars().TELEGRAM_BOT_TOKEN ?? '';
if (!/^\d+:[\w-]{30,}$/.test(token)) {
  console.error('\n✋ No valid TELEGRAM_BOT_TOKEN in .dev.vars yet. Open it with:  notepad .dev.vars\n');
  process.exit(1);
}

async function tg(method, body = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.description}`);
  return data.result;
}

const me = await tg('getMe');
console.log(`Bot: @${me.username} (${me.first_name})`);
// Never take the bot away from the live site: once production has a webhook, local relaying would break approvals.
{
  const info = await tg('getWebhookInfo');
  if (info?.url && !process.argv.includes('--force')) {
    console.error(`\n✋ The bot is connected to the live site (${info.url}).\n   Running this would disconnect it and live orders could not be approved.\n   Approve live orders in Telegram as usual; for local tests use the dashboard (/admin) instead.\n`);
    process.exit(1);
  }
}
await tg('deleteWebhook'); // getUpdates only works without a webhook
const updates = await tg('getUpdates', { timeout: 0, allowed_updates: ['message'] });

const registrations = updates
  .map((u) => u.message)
  .filter((m) => m && ['group', 'supergroup'].includes(m.chat.type) && /^\/register(@\w+)?$/.test((m.text ?? '').trim()));
if (registrations.length === 0) {
  console.error('\n✋ No "/register" message found from a group.');
  console.error('   In your private group, send:  /register   (each partner), then run this again within 24 hours.\n');
  process.exit(1);
}

// Use the group of the most recent /register.
const chat = registrations[registrations.length - 1].chat;
const people = new Map();
for (const m of registrations) if (m.chat.id === chat.id && m.from && !m.from.is_bot) people.set(m.from.id, m.from);

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const sql = [
  `UPDATE settings SET value = ${q(chat.id)}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE key = 'telegram_chat_id';`,
  ...[...people.values()].map((p) => {
    const name = [p.first_name, p.last_name].filter(Boolean).join(' ').slice(0, 60) || `User ${p.id}`;
    // Email is a placeholder until the admin dashboard (Phase 7) links the partner's Google login.
    return `INSERT INTO admin_users (id, email, name, role, telegram_user_id, is_active) VALUES (${q(`adm_tg_${p.id}`)}, ${q(`tg${p.id}@telegram.invalid`)}, ${q(name)}, 'partner', ${Number(p.id)}, 1)
            ON CONFLICT(telegram_user_id) DO UPDATE SET name = excluded.name, is_active = 1;`;
  }),
].join('\n');

const wranglerJs = path.resolve('node_modules/wrangler/bin/wrangler.js');
execFileSync(process.execPath, [wranglerJs, 'd1', 'execute', 'preset-store-db', '--local', '--command', sql], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, CI: 'true' },
});

// Mark these updates as read so they are not processed again.
await tg('getUpdates', { offset: updates[updates.length - 1].update_id + 1, timeout: 0 });

const names = [...people.values()].map((p) => p.first_name).join(', ');
await tg('sendMessage', { chat_id: chat.id, text: `✅ Connected to Preset Store (local test).\nApprovers: ${names}` });
console.log(`\n✅ Group: "${chat.title}" (${chat.id})`);
console.log(`✅ Approvers: ${names}`);
console.log('\nNext: keep "npm run dev" running, and in another window run:  npm run telegram:poll\n');
