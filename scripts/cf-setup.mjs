// Creates the REAL Cloudflare resources (free tier) and prepares the production database.
// Usage (after `npx wrangler login`):  npm run cf:setup
// Safe to run again: anything that already exists is kept.
//   1. D1 database "preset-store-db"  → its ID is written into wrangler.jsonc
//   2. R2 buckets preset-slips, preset-products, preset-media (private)
//   3. Database migrations applied to the real database (tables only — NO sample products)
// Your local development data is not touched (wrangler.jsonc keeps preview_database_id for local).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DB_NAME = 'preset-store-db';
const BUCKETS = ['preset-slips', 'preset-products', 'preset-media'];
const LOCAL_ID = '00000000-0000-0000-0000-000000000000';

const wranglerJs = path.resolve('node_modules/wrangler/bin/wrangler.js');
/** Run wrangler; returns stdout (or prints live when `show` is true). */
function wrangler(args, { show = false } = {}) {
  return execFileSync(process.execPath, [wranglerJs, ...args], {
    encoding: 'utf8',
    stdio: show ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: 'true' },
  });
}
function errText(err) {
  const e = /** @type {{ stdout?: string; stderr?: string; message?: string }} */ (err);
  return `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message ?? ''}`;
}
function stop(msg) {
  console.error(`\n✋ ${msg}\n`);
  process.exit(1);
}

// 0. Logged in?
try {
  const who = wrangler(['whoami']);
  const email = who.match(/associated with the email\s+(\S+)/)?.[1];
  console.log(`✅ Logged in to Cloudflare${email ? ` as ${email.replace(/\.$/, '')}` : ''}`);
} catch (err) {
  stop(`Not logged in. Run:  npx.cmd wrangler login   then try again.\n${errText(err).slice(0, 300)}`);
}

// 1. D1 database
function findDb() {
  const list = JSON.parse(wrangler(['d1', 'list', '--json']));
  return list.find((d) => d.name === DB_NAME);
}
let db = findDb();
if (db) console.log(`✅ D1 database already exists (${db.uuid})`);
else {
  console.log('… creating D1 database');
  try {
    wrangler(['d1', 'create', DB_NAME]);
  } catch (err) {
    stop(`Could not create the database:\n${errText(err).slice(0, 600)}`);
  }
  db = findDb();
  if (!db) stop('Database was created but could not be found. Run this command again.');
  console.log(`✅ D1 database created (${db.uuid})`);
}

// Write the real ID into wrangler.jsonc; keep local development on its own database.
const cfgPath = 'wrangler.jsonc';
let cfg = readFileSync(cfgPath, 'utf8');
const before = cfg;
cfg = cfg.replace(/"database_id":\s*"[^"]*"/, `"database_id": "${db.uuid}"`);
if (!cfg.includes('"preview_database_id"')) {
  cfg = cfg.replace(/("database_id":\s*"[^"]*",)/, `$1\n      // Local development keeps using its own database (your test orders and settings).\n      "preview_database_id": "${LOCAL_ID}",`);
}
if (cfg !== before) {
  writeFileSync(cfgPath, cfg);
  console.log('✅ wrangler.jsonc updated with the database ID');
}

// 2. R2 buckets
let existing = [];
try {
  existing = [...wrangler(['r2', 'bucket', 'list']).matchAll(/name:\s+(\S+)/g)].map((m) => m[1]);
} catch (err) {
  const t = errText(err);
  if (/enable R2|10042/i.test(t)) stop('R2 is not enabled on this Cloudflare account yet. In the dashboard open R2 → "Purchase R2 Plan" (free tier, $0), then run this again.');
  stop(`Could not list R2 buckets:\n${t.slice(0, 600)}`);
}
for (const b of BUCKETS) {
  if (existing.includes(b)) {
    console.log(`✅ R2 bucket ${b} already exists`);
    continue;
  }
  try {
    wrangler(['r2', 'bucket', 'create', b]);
    console.log(`✅ R2 bucket ${b} created`);
  } catch (err) {
    const t = errText(err);
    if (/enable R2|10042/i.test(t)) stop('R2 is not enabled on this Cloudflare account yet. In the dashboard open R2 → "Purchase R2 Plan" (free tier, $0), then run this again.');
    stop(`Could not create bucket ${b}:\n${t.slice(0, 600)}`);
  }
}

// 3. Tables in the real database
console.log('… applying database migrations to the REAL database');
try {
  wrangler(['d1', 'migrations', 'apply', DB_NAME, '--remote'], { show: true });
} catch (err) {
  stop(`Migrations failed:\n${errText(err).slice(0, 600)}`);
}

console.log(`
🎉 Cloudflare is ready:
   • D1 ${DB_NAME} (${db.uuid})
   • R2 ${BUCKETS.join(', ')}
Nothing is public yet — the website is deployed in the next step.`);
