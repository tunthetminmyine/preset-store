// LOCAL DEVELOPMENT ONLY. Telegram can't reach your PC, so this script asks Telegram for button taps and
// passes them to your local site, and sends new orders to the group every few seconds.
// On the live site (Phase 8) Telegram calls the Worker directly (webhook) and this script isn't used.
// Usage: keep `npm run dev` running, then in another window:  npm run telegram:poll   (Ctrl+C to stop)
import { readFileSync } from 'node:fs';

const vars = {};
for (const line of readFileSync('.dev.vars', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) vars[m[1]] = m[2];
}
const token = vars.TELEGRAM_BOT_TOKEN ?? '';
const secret = vars.TELEGRAM_WEBHOOK_SECRET ?? '';
const site = process.argv[2] ?? 'http://localhost:5173';
if (!/^\d+:[\w-]{30,}$/.test(token)) {
  console.error('✋ No valid TELEGRAM_BOT_TOKEN in .dev.vars');
  process.exit(1);
}

async function tg(method, body = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function housekeeping() {
  try {
    const r = await fetch(`${site}/api/dev/housekeeping`, { method: 'POST' }).then((x) => x.json());
    const s = r?.data?.telegram;
    if (s?.sent || s?.failed) console.log(`📤 new-order messages sent: ${s.sent}, failed: ${s.failed}`);
  } catch {
    console.log(`… waiting for the site at ${site} (is "npm run dev" running?)`);
  }
}

await tg('deleteWebhook');
console.log(`Relaying Telegram ⇄ ${site}  (Ctrl+C to stop)`);
setInterval(housekeeping, 10_000);
void housekeeping();

let offset = 0;
for (;;) {
  const data = await tg('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }).catch(() => null);
  if (!data?.ok) {
    await new Promise((r) => setTimeout(r, 3000));
    continue;
  }
  for (const update of data.result) {
    offset = update.update_id + 1;
    const what = update.callback_query ? `button "${update.callback_query.data?.split(':')[0]}" from ${update.callback_query.from.first_name}` : 'message';
    try {
      const res = await fetch(`${site}/api/telegram/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
        body: JSON.stringify(update),
      });
      console.log(`👆 ${what} → ${res.status}`);
    } catch {
      console.log(`⚠️  ${what} — site not reachable`);
    }
  }
}
