// Admin login check. In production, Cloudflare Access (Google login) sits in front of /admin and /api/admin
// and adds a signed JWT to every request. We verify that JWT ourselves too (defence in depth), then look up
// the email in `admin_users`. Locally (APP_ENV=development) there is no Access, so DEV_ADMIN_EMAIL is used.
import type { Fetcher } from './telegram';

export interface AccessIdentity {
  email: string;
}

export type AccessResult = { ok: true; identity: AccessIdentity } | { ok: false; status: 401 | 503; reason: string };

interface Jwk extends JsonWebKey {
  kid?: string;
}

const JWKS_TTL_MS = 10 * 60 * 1000;
let jwksCache: { url: string; keys: Jwk[]; at: number } | null = null;

/** For tests. */
export function clearAccessKeyCache() {
  jwksCache = null;
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlJson(s: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function loadKeys(teamDomain: string, fetcher: Fetcher, force = false): Promise<Jwk[]> {
  const url = `https://${teamDomain}/cdn-cgi/access/certs`;
  if (!force && jwksCache && jwksCache.url === url && Date.now() - jwksCache.at < JWKS_TTL_MS) return jwksCache.keys;
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`Access certs HTTP ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache = { url, keys, at: Date.now() };
  return keys;
}

/** Verify a Cloudflare Access JWT (RS256): signature, audience, issuer and expiry. */
export async function verifyAccessJwt(
  token: string,
  opts: { teamDomain: string; aud: string; fetcher?: Fetcher; now?: Date },
): Promise<AccessIdentity | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, sig] = parts as [string, string, string];
  const header = b64urlJson(h);
  const payload = b64urlJson(p);
  if (!header || !payload || header.alg !== 'RS256') return null;

  const fetcher = opts.fetcher ?? ((input, init) => fetch(input, init));
  let keys = await loadKeys(opts.teamDomain, fetcher);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await loadKeys(opts.teamDomain, fetcher, true); // keys rotate
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) return null;

  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`));
  if (!valid) return null;

  const nowS = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(opts.aud)) return null;
  if (payload.iss !== `https://${opts.teamDomain}`) return null;
  if (typeof payload.exp !== 'number' || payload.exp < nowS) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > nowS + 60) return null;
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email || !email.includes('@')) return null;
  return { email };
}

export async function authenticateAdminRequest(env: Env, req: Request, fetcher?: Fetcher): Promise<AccessResult> {
  const token = req.headers.get('cf-access-jwt-assertion');
  const team = (env.ACCESS_TEAM_DOMAIN ?? '').trim();
  const aud = (env.ACCESS_AUD ?? '').trim();

  if (env.APP_ENV === 'development' && !token) {
    const email = (env.DEV_ADMIN_EMAIL || 'hello@taggerth.com').toLowerCase();
    return { ok: true, identity: { email } };
  }
  if (!team || !aud) return { ok: false, status: 503, reason: 'Admin login is not configured yet.' };
  if (!token) return { ok: false, status: 401, reason: 'Please sign in.' };
  try {
    const identity = await verifyAccessJwt(token, { teamDomain: team, aud, fetcher });
    return identity ? { ok: true, identity } : { ok: false, status: 401, reason: 'Your sign-in is not valid. Please sign in again.' };
  } catch (err) {
    console.error('access verify', err);
    return { ok: false, status: 503, reason: 'Could not check your sign-in. Please try again.' };
  }
}
