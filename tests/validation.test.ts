import { describe, expect, it } from 'vitest';
import { validateCheckout } from '../src/shared/validation';
import type { CheckoutInput } from '../src/shared/validation';

const valid: CheckoutInput = {
  name: 'Aung Aung',
  email: 'Customer@Example.com ',
  emailConfirm: 'customer@example.com',
  txnRef: '0123456789012345',
  slip: { type: 'image/jpeg', size: 300_000 },
  agree: true,
};

describe('validateCheckout', () => {
  it('accepts a valid order (email compared case-insensitively)', () => {
    expect(validateCheckout(valid)).toEqual({});
  });
  it('accepts a Burmese name', () => {
    expect(validateCheckout({ ...valid, name: 'အောင်အောင်' })).toEqual({});
  });
  it('flags a missing name and bad email', () => {
    expect(validateCheckout({ ...valid, name: ' ', email: 'nope' })).toMatchObject({ name: 'name', email: 'email' });
  });
  it('flags mismatched emails', () => {
    expect(validateCheckout({ ...valid, emailConfirm: 'other@example.com' })).toEqual({ emailConfirm: 'emailMatch' });
  });
  it('flags a bad transaction ID', () => {
    expect(validateCheckout({ ...valid, txnRef: '12' }).txnRef).toBe('txnRef');
    expect(validateCheckout({ ...valid, txnRef: "1234567'; DROP" }).txnRef).toBe('txnRef');
  });
  it('checks the slip', () => {
    expect(validateCheckout({ ...valid, slip: null }).slip).toBe('slipMissing');
    expect(validateCheckout({ ...valid, slip: { type: 'application/pdf', size: 10 } }).slip).toBe('slipType');
    expect(validateCheckout({ ...valid, slip: { type: 'image/png', size: 6 * 1024 * 1024 } }).slip).toBe('slipSize');
  });
  it('requires agreement to the terms', () => {
    expect(validateCheckout({ ...valid, agree: false })).toEqual({ agree: 'agree' });
  });
});
