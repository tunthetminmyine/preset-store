// Rebuilds the LOCAL development database from scratch: migrations + sample data.
// Usage: npm run db:reset   (never touches the real Cloudflare database)
import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';

rmSync('.wrangler/state/v3/d1', { recursive: true, force: true });
// CI=true makes Wrangler skip its "continue? (Y/n)" question — safe here because this only touches the LOCAL database.
const run = (cmd) => execSync(cmd, { stdio: 'inherit', shell: true, env: { ...process.env, CI: 'true' } });
run('npx wrangler d1 migrations apply preset-store-db --local');
run('npx wrangler d1 execute preset-store-db --local --file scripts/seed-sample.sql');
console.log('\nLocal database ready with sample data.');
