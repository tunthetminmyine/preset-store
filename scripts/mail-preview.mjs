// LOCAL DEVELOPMENT ONLY: pretends to be the Apps Script mail sender.
// Takes waiting emails from your local site exactly like Apps Script will (signed requests), saves each one
// as an .html file in private/email-preview/ (git-ignored) and opens nothing — no real email is sent.
// Usage (with `npm run dev` running):  npm run mail:preview            (once)
//                                       npm run mail:preview -- --watch (keep checking every 10 s)
import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const vars = {};
for (const line of readFileSync('.dev.vars', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) vars[m[1]] = m[2];
}
const secret = vars.MAIL_HMAC_SECRET ?? '';
const site = process.argv.find((a) => a.startsWith('http')) ?? 'http://localhost:5173';
const outDir = path.resolve('private/email-preview');

async function call(apiPath, payload) {
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID().replace(/-/g, '');
  const signature = createHmac('sha256', secret).update(['POST', apiPath, ts, nonce, body].join('\n')).digest('hex');
  const res = await fetch(site + apiPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-timestamp': ts, 'x-nonce': nonce, 'x-signature': signature },
    body,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${apiPath} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}

async function once() {
  const { data } = await call('/api/mail/claim', { limit: 10 });
  if (data.jobs.length === 0) return 0;
  mkdirSync(outDir, { recursive: true });
  for (const job of data.jobs) {
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}_${job.subject.replace(/[^\w-]+/g, '_').slice(0, 50)}.html`;
    writeFileSync(path.join(outDir, name), `<!-- To: ${job.to} | Subject: ${job.subject} -->\n${job.htmlBody}`);
    console.log(`✉️  "${job.subject}" → ${job.to}\n    saved: private/email-preview/${name}`);
    const link = job.body.match(/https?:\/\/\S+\/download\/\S+/);
    if (link) console.log(`    download link: ${link[0]}`);
  }
  await call('/api/mail/ack', { results: data.jobs.map((j) => ({ id: j.id, status: 'sent' })) });
  return data.jobs.length;
}

if (!secret) {
  console.error('✋ MAIL_HMAC_SECRET missing in .dev.vars');
  process.exit(1);
}
const watch = process.argv.includes('--watch');
do {
  try {
    const n = await once();
    if (!watch && n === 0) console.log('No emails waiting.');
  } catch (err) {
    console.log(`⚠️  ${err.message} (is "npm run dev" running and restarted after editing .dev.vars?)`);
    if (!watch) process.exit(1);
  }
  if (watch) await new Promise((r) => setTimeout(r, 10_000));
} while (watch);
