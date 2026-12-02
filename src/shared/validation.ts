// Checkout form validation. Used by the browser for instant feedback now;
// the Worker repeats the same checks in Phase 4 (the browser is never trusted).

export const SLIP_MAX_BYTES = 5 * 1024 * 1024;
export const SLIP_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export interface CheckoutInput {
  name: string;
  email: string;
  emailConfirm: string;
  txnRef: string;
  slip: { type: string; size: number } | null;
  agree: boolean;
}

export type CheckoutErrorKey = 'name' | 'email' | 'emailMatch' | 'txnRef' | 'slipMissing' | 'slipType' | 'slipSize' | 'agree';
export type CheckoutField = 'name' | 'email' | 'emailConfirm' | 'txnRef' | 'slip' | 'agree';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TXN_RE = /^[A-Za-z0-9-]{6,40}$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateCheckout(input: CheckoutInput): Partial<Record<CheckoutField, CheckoutErrorKey>> {
  const errors: Partial<Record<CheckoutField, CheckoutErrorKey>> = {};
  const name = input.name.trim();
  if (name.length < 2 || name.length > 100) errors.name = 'name';

  const email = normalizeEmail(input.email);
  if (!EMAIL_RE.test(email) || email.length > 254) errors.email = 'email';
  else if (normalizeEmail(input.emailConfirm) !== email) errors.emailConfirm = 'emailMatch';

  if (!TXN_RE.test(input.txnRef.trim())) errors.txnRef = 'txnRef';

  if (!input.slip) errors.slip = 'slipMissing';
  else if (!(SLIP_TYPES as readonly string[]).includes(input.slip.type)) errors.slip = 'slipType';
  else if (input.slip.size > SLIP_MAX_BYTES) errors.slip = 'slipSize';

  if (!input.agree) errors.agree = 'agree';
  return errors;
}
