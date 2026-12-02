import { describe, expect, it } from 'vitest';
import { cartTotals, formatMmk, unitPrice } from '../src/shared/pricing';

describe('unitPrice', () => {
  it('uses the sale price when lower', () => {
    expect(unitPrice({ id: 'a', priceMmk: 30000, salePriceMmk: 22000 })).toBe(22000);
  });
  it('ignores a sale price that is not lower', () => {
    expect(unitPrice({ id: 'a', priceMmk: 30000, salePriceMmk: 30000 })).toBe(30000);
    expect(unitPrice({ id: 'a', priceMmk: 30000, salePriceMmk: 45000 })).toBe(30000);
  });
  it('ignores a non-integer or negative sale price', () => {
    expect(unitPrice({ id: 'a', priceMmk: 30000, salePriceMmk: 1.5 })).toBe(30000);
    expect(unitPrice({ id: 'a', priceMmk: 30000, salePriceMmk: -1 })).toBe(30000);
  });
});

describe('cartTotals', () => {
  it('sums prices and discounts', () => {
    const t = cartTotals([
      { id: 'a', priceMmk: 30000, salePriceMmk: 22000 },
      { id: 'b', priceMmk: 15000 },
    ]);
    expect(t).toEqual({ subtotalMmk: 45000, discountMmk: 8000, totalMmk: 37000, itemCount: 2 });
  });
  it('counts a digital product only once', () => {
    const t = cartTotals([
      { id: 'a', priceMmk: 10000 },
      { id: 'a', priceMmk: 10000 },
    ]);
    expect(t.totalMmk).toBe(10000);
    expect(t.itemCount).toBe(1);
  });
  it('handles an empty cart', () => {
    expect(cartTotals([])).toEqual({ subtotalMmk: 0, discountMmk: 0, totalMmk: 0, itemCount: 0 });
  });
  it('rejects invalid prices', () => {
    expect(() => cartTotals([{ id: 'x', priceMmk: -5 }])).toThrow();
    expect(() => cartTotals([{ id: 'x', priceMmk: 9.99 }])).toThrow();
  });
});

describe('formatMmk', () => {
  it('formats with thousands separators', () => {
    expect(formatMmk(125000)).toBe('125,000 Ks');
    expect(formatMmk(0)).toBe('0 Ks');
  });
});
