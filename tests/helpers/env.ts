// Gives tests a real local D1 database (Cloudflare's own engine via Wrangler), in memory,
// with all migrations applied. Optionally loads the sample catalogue.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { getPlatformProxy } from 'wrangler';

const root = path.resolve(import.meta.dirname, '../..');

/** Split a .sql file into single statements (our migrations never put ';' inside strings except at line ends). */
export function splitSql(sql: string): string[] {
  return sql
    .split(/;\s*$/m)
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter((s) => s.length > 0);
}

async function runFile(db: D1Database, file: string) {
  const statements = splitSql(readFileSync(file, 'utf8'));
  await db.batch(statements.map((s) => db.prepare(s)));
}

export interface TestEnv {
  env: Env;
  dispose: () => Promise<void>;
}

export async function createTestEnv(opts: { seed?: boolean } = {}): Promise<TestEnv> {
  const proxy = await getPlatformProxy<Env>({ configPath: path.join(root, 'wrangler.jsonc'), persist: false });
  const db = proxy.env.DB;
  const dir = path.join(root, 'migrations');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) await runFile(db, path.join(dir, f));
  if (opts.seed) await runFile(db, path.join(root, 'scripts/seed-sample.sql'));
  return { env: proxy.env, dispose: () => proxy.dispose() };
}
