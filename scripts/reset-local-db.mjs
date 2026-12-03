// Rebuilds the LOCAL development database from scratch: migrations + sample data.
// Usage: npm run db:reset   (never touches the real Cloudflare database)
// Stop every running `npm run dev` first — Windows cannot delete database files that are in use.
import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';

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
// CI=true makes Wrangler skip its "continue? (Y/n)" question — safe here because this only touches the LOCAL database.
const run = (cmd) => execSync(cmd, { stdio: 'inherit', shell: true, env: { ...process.env, CI: 'true' } });
run('npx wrangler d1 migrations apply preset-store-db --local');
run('npx wrangler d1 execute preset-store-db --local --file scripts/seed-sample.sql');
console.log('\nLocal database ready with sample data.');
