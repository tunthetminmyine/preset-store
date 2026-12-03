// Cloudflare Turnstile (free bot protection). The browser widget gives a token; we confirm it here.
// Docs: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/

export interface TurnstileResult {
  success: boolean;
  hostname?: string;
  errorCodes: string[];
}

export type TurnstileVerifier = (token: string, secret: string, remoteIp: string | null) => Promise<TurnstileResult>;

export const verifyTurnstile: TurnstileVerifier = async (token, secret, remoteIp) => {
  if (!token || token.length > 2048) return { success: false, errorCodes: ['missing-input-response'] };
  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  if (remoteIp) body.append('remoteip', remoteIp);
  body.append('idempotency_key', crypto.randomUUID());
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const data = (await res.json()) as { success?: boolean; hostname?: string; 'error-codes'?: string[] };
    return { success: data.success === true, hostname: data.hostname, errorCodes: data['error-codes'] ?? [] };
  } catch {
    return { success: false, errorCodes: ['network-error'] };
  }
};
