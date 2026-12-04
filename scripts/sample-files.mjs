// Adds the sample download files (DB rows + tiny files in the local PRODUCTS bucket) WITHOUT resetting anything.
// Usage: npm run files:sample      (also run automatically by `npm run db:reset`)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const wranglerJs = path.resolve('node_modules/wrangler/bin/wrangler.js');
const run = (args, quiet = false) =>
  execFileSync(process.execPath, [wranglerJs, ...args], { stdio: quiet ? 'ignore' : ['ignore', 'ignore', 'inherit'], env: { ...process.env, CI: 'true' } });

const seed = readFileSync('scripts/seed-sample.sql', 'utf8');
const sql = seed.split('-- Sample download files')[1]?.split('\n').filter((l) => /^(INSERT|DELETE)/.test(l)).join('\n');
if (!sql) throw new Error('No sample file section in scripts/seed-sample.sql');
run(['d1', 'execute', 'preset-store-db', '--local', '--command', sql]);

const keys = [...new Set([...seed.matchAll(/'(samples\/[\w-]+-SAMPLE\.txt)'/g)].map((m) => m[1]))];
const dir = mkdtempSync(path.join(tmpdir(), 'preset-'));
for (const key of keys) {
  const file = path.join(dir, path.basename(key));
  writeFileSync(file, `SAMPLE FILE for local testing — ${path.basename(key)}\nReal preset/LUT files are uploaded in the admin dashboard (Phase 7).\n`.padEnd(200, ' '));
  run(['r2', 'object', 'put', `preset-products/${key}`, '--file', file, '--content-type', 'text/plain', '--local'], true);
}
rmSync(dir, { recursive: true, force: true });
console.log(`✅ ${keys.length} sample download files ready (local).`);
