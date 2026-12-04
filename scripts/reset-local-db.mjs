// Rebuilds the LOCAL development database from scratch: migrations + sample data + sample download files.
// Usage: npm run db:reset   (never touches the real Cloudflare database)
// Stop every running `npm run dev` first — Windows cannot delete database files that are in use.
// Note: this also clears KBZPay details and the Telegram group link; re-run `npm run kbzpay` and `npm run telegram:setup`.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';

try {
  rmSync('.wrangler/state/v3/d1', { recursive: true, force: true });
} catch (err) {
  const code = /** @type {{ code?: string }} */ (err).code;
  if (code === 'EPERM' || code === 'EBUSY') {
    console.error(
      '\n✋ The local database is still in use, so it could not be reset.\n' +
        '   Stop the website first: press Ctrl+C in EVERY window where "npm run dev" is running\n' +
        '   (or close those windows), then run this command again.\n',
    );
    process.exit(1);
  }
  throw err;
}

// Run Wrangler's own script with Node (no shell). CI=true skips "continue? (Y/n)" — safe: LOCAL database only.
const wranglerJs = path.resolve('node_modules/wrangler/bin/wrangler.js');
const wrangler = (...args) => execFileSync(process.execPath, [wranglerJs, ...args], { stdio: 'inherit', env: { ...process.env, CI: 'true' } });

wrangler('d1', 'migrations', 'apply', 'preset-store-db', '--local');
wrangler('d1', 'execute', 'preset-store-db', '--local', '--file', 'scripts/seed-sample.sql');

// Sample download files (DB rows + tiny files in the local PRODUCTS bucket).
execFileSync(process.execPath, ['scripts/sample-files.mjs'], { stdio: 'inherit' });
console.log('\nLocal database ready with sample data.');
