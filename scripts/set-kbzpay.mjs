// Set the KBZPay details shown at checkout (LOCAL database; add --remote in Phase 8 for the live site).
// Usage (PowerShell: use npm.cmd):
//   npm run kbzpay -- --name "Account Name" --phone "09 123 456 789" --qr "C:\path\to\qr.png"
//   npm run kbzpay -- --no-phone      (hide the phone number at checkout; customers scan the QR instead)
// Every option is optional; only the ones you pass are changed. Admin dashboard replaces this in Phase 7.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const remote = args.includes('--remote');
const where = remote ? '--remote' : '--local';
// Run Wrangler's own script with Node directly (no shell), so names with spaces/quotes work on Windows too.
const wranglerJs = path.resolve('node_modules/wrangler/bin/wrangler.js');
const wrangler = (...a) => execFileSync(process.execPath, [wranglerJs, ...a], { stdio: 'inherit', env: { ...process.env, CI: 'true' } });
const sqlText = (s) => `'${String(s).replace(/'/g, "''")}'`;

const updates = [];
const name = opt('name');
const phone = opt('phone');
const qr = opt('qr');
if (name !== undefined) updates.push(`UPDATE settings SET value = ${sqlText(name.slice(0, 100))}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE key = 'kbzpay_account_name';`);
if (args.includes('--no-phone')) updates.push(`UPDATE settings SET value = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE key = 'kbzpay_phone';`);
else if (phone !== undefined) updates.push(`UPDATE settings SET value = ${sqlText(phone.slice(0, 30))}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE key = 'kbzpay_phone';`);

if (qr !== undefined) {
  if (!existsSync(qr)) throw new Error(`QR file not found: ${qr}`);
  const head = readFileSync(qr).subarray(0, 12);
  const type =
    head[0] === 0xff && head[1] === 0xd8 ? 'image/jpeg' : head[0] === 0x89 && head[1] === 0x50 ? 'image/png' : head.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null;
  if (!type) throw new Error('QR must be a JPG, PNG or WebP image.');
  const key = `settings/kbzpay-qr-${Date.now()}${path.extname(qr).toLowerCase() || '.png'}`;
  wrangler('r2', 'object', 'put', `preset-media/${key}`, '--file', qr, '--content-type', type, where);
  updates.push(`UPDATE settings SET value = ${sqlText(key)}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE key = 'kbzpay_qr_key';`);
}

if (updates.length === 0) {
  console.log('Nothing to change. Example: npm run kbzpay -- --name "Account Name" --phone "09 123 456 789" --qr qr.png');
  process.exit(0);
}
wrangler('d1', 'execute', 'preset-store-db', where, '--command', updates.join(' '));
console.log(`\nKBZPay details updated (${remote ? 'LIVE site' : 'local'}).`);
