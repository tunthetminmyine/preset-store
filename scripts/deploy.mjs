// Builds and deploys the store to Cloudflare, uploads secrets, and (first time) copies your local settings.
// Usage (after `npm run cf:setup`):  npm run deploy
// Safe to run again for every update.
//
// What it does:
//   1. Secrets: creates private/production-secrets.json (gitignored) with random IP_HASH_SALT, TELEGRAM_WEBHOOK_SECRET
//      and MAIL_HMAC_SECRET (made once, then reused). TELEGRAM_BOT_TOKEN is read from .dev.vars. Values are never printed.
//   2. Builds the site and deploys the Worker.
//   3. Uploads the secrets. Asks once for the Turnstile SECRET key (wrangler hides what you type).
//   4. First time only: copies KBZPay name/phone/QR, the Telegram group and Telegram approvers from your LOCAL database.
//   5. Points the Telegram bot at the live site (webhook) — only once preset.taggerth.com answers.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DB = 'preset-store-db';
const SITE = 'https://preset.taggerth.com';
const SECRETS_FILE = 'private/production-secrets.json';
const UPLOAD_FILE = 'private/.secrets-upload.json';

const wranglerJs = path.resolve('node_modules/wrangler/bin/wrangler.js');
const viteJs = path.resolve('node_modules/vite/bin/vite.js');
const env = { ...process.env, CI: 'true' };
function run(js, args, { show = false, interactive = false } = {}) {
  return execFileSync(process.execPath, [js, ...args], {
    encoding: 'utf8',
    stdio: interactive ? 'inherit' : show ? ['ignore', 'inherit', 'inherit'] : ['ignore', 'pipe', 'pipe'],
    env: interactive ? process.env : env,
  });
}
const wrangler = (args, opts) => run(wranglerJs, args, opts);
const errText = (err) => `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
function stop(msg) {
  console.error(`\n✋ ${msg}\n`);
  process.exit(1);
}
const sq = (v) => `'${String(v).replace(/'/g, "''")}'`;

// ── 0. Checks ──
try {
  wrangler(['whoami']);
} catch {
  stop('Not logged in. Run:  npx.cmd wrangler login   then try again.');
}
if (readFileSync('wrangler.jsonc', 'utf8').includes('"database_id": "00000000-0000-0000-0000-000000000000"')) {
  stop('The real database is not set up yet. Run:  npm.cmd run cf:setup');
}

// ── 1. Secrets file ──
mkdirSync('private', { recursive: true });
const secrets = existsSync(SECRETS_FILE) ? JSON.parse(readFileSync(SECRETS_FILE, 'utf8')) : {};
for (const k of ['IP_HASH_SALT', 'TELEGRAM_WEBHOOK_SECRET', 'MAIL_HMAC_SECRET']) {
  if (!secrets[k]) secrets[k] = randomBytes(32).toString('hex');
}
writeFileSync(SECRETS_FILE, JSON.stringify(secrets, null, 2) + '\n');
const devVars = existsSync('.dev.vars') ? readFileSync('.dev.vars', 'utf8') : '';
const botToken = devVars.match(/^TELEGRAM_BOT_TOKEN=(.+)$/m)?.[1]?.trim() ?? '';
if (!/^\d+:[\w-]{30,}$/.test(botToken)) stop('TELEGRAM_BOT_TOKEN in .dev.vars looks empty or wrong.');
console.log('✅ Secrets ready (private/production-secrets.json — keep it private, never commit it)');

// ── 2. Build + deploy ──
console.log('… building the website');
try {
  run(viteJs, ['build'], { show: true });
} catch {
  stop('Build failed (see the messages above).');
}
console.log('… deploying to Cloudflare');
let out = '';
try {
  out = wrangler(['deploy']);
} catch (err) {
  stop(`Deploy failed:\n${errText(err).slice(0, 1500)}`);
}
const workersDev = out.match(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/)?.[0] ?? '';
console.log(`✅ Deployed${workersDev ? ` — test address: ${workersDev}` : ''}`);

// ── 3. Upload secrets ──
writeFileSync(UPLOAD_FILE, JSON.stringify({ ...secrets, TELEGRAM_BOT_TOKEN: botToken }));
try {
  wrangler(['secret', 'bulk', UPLOAD_FILE]);
} catch (err) {
  rmSync(UPLOAD_FILE, { force: true });
  stop(`Uploading secrets failed:\n${errText(err).slice(0, 600)}`);
}
rmSync(UPLOAD_FILE, { force: true });
let names = [];
try {
  names = JSON.parse(wrangler(['secret', 'list'])).map((s) => s.name);
} catch {
  /* older wrangler: ask anyway below */
}
if (!names.includes('TURNSTILE_SECRET_KEY')) {
  console.log('\n🔑 Paste the Turnstile SECRET key (Cloudflare → Turnstile → "Preset Store checkout"), then Enter:');
  try {
    wrangler(['secret', 'put', 'TURNSTILE_SECRET_KEY'], { interactive: true });
  } catch {
    stop('Turnstile secret was not saved. Run this command again.');
  }
}
console.log('✅ Secrets uploaded');

// ── 4. First time: copy settings from the local database ──
const q = (sql, where) => JSON.parse(wrangler(['d1', 'execute', DB, where, '--json', '--command', sql]))[0]?.results ?? [];
const remote = Object.fromEntries(q(`SELECT key, value FROM settings`, '--remote').map((r) => [r.key, r.value]));
if (!remote.kbzpay_qr_key) {
  console.log('… copying KBZPay + Telegram settings from your local database (first time only)');
  const local = Object.fromEntries(q(`SELECT key, value FROM settings`, '--local').map((r) => [r.key, r.value]));
  const stmts = [];
  for (const k of ['kbzpay_account_name', 'kbzpay_phone', 'telegram_chat_id']) {
    if (local[k]) stmts.push(`INSERT INTO settings (key, value) VALUES (${sq(k)}, ${sq(local[k])}) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`);
  }
  for (const a of q(`SELECT id, email, name, role, partner_id, telegram_user_id FROM admin_users WHERE telegram_user_id IS NOT NULL`, '--local')) {
    stmts.push(
      `INSERT INTO admin_users (id, email, name, role, partner_id, telegram_user_id) VALUES (${sq(a.id)}, ${sq(a.email)}, ${sq(a.name)}, ${sq(a.role)}, ${a.partner_id ? sq(a.partner_id) : 'NULL'}, ${sq(a.telegram_user_id)}) ON CONFLICT DO NOTHING;`,
    );
  }
  if (local.kbzpay_qr_key) {
    const tmp = 'private/.qr-copy';
    try {
      wrangler(['r2', 'object', 'get', `preset-media/${local.kbzpay_qr_key}`, '--local', '--file', tmp]);
      const type = local.kbzpay_qr_key.endsWith('.png') ? 'image/png' : local.kbzpay_qr_key.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      wrangler(['r2', 'object', 'put', `preset-media/${local.kbzpay_qr_key}`, '--remote', '--file', tmp, '--content-type', type]);
      stmts.push(`INSERT INTO settings (key, value) VALUES ('kbzpay_qr_key', ${sq(local.kbzpay_qr_key)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`);
    } catch (err) {
      console.warn(`⚠️  Could not copy the KBZPay QR (upload it in the dashboard → Settings instead):\n${errText(err).slice(0, 300)}`);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  if (stmts.length) {
    const sqlFile = 'private/.settings-copy.sql';
    writeFileSync(sqlFile, stmts.join('\n'));
    try {
      wrangler(['d1', 'execute', DB, '--remote', '--file', sqlFile]);
    } finally {
      rmSync(sqlFile, { force: true });
    }
  }
  console.log('✅ Settings copied (KBZPay name/QR, Telegram group, Telegram approvers)');
} else {
  console.log('✅ Live settings already set (change them in the dashboard)');
}

// ── 5. Telegram webhook (only when the real address works) ──
const live = await fetch(`${SITE}/api/health`).then((r) => r.ok).catch(() => false);
if (live) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${SITE}/api/telegram/webhook`, secret_token: secrets.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false }),
  }).then((r) => r.json()).catch(() => null);
  console.log(res?.ok ? '✅ Telegram buttons now go to the live site' : `⚠️  Telegram webhook not set: ${res?.description ?? 'network error'}`);
} else {
  console.log(`ℹ️  ${SITE} is not live yet (DNS) — Telegram webhook will be set when you run this again after the DNS move.`);
}

console.log(`
🎉 Done.${workersDev ? `\n   Test address: ${workersDev}/api/health` : ''}
   Live address: ${SITE}  (after the DNS move)
   Apps Script needs MAIL_HMAC_SECRET from ${SECRETS_FILE}.`);
