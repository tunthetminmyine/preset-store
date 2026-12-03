import { describe, expect, it } from 'vitest';
import { allocateDiscount, buildRevenueRecords, splitRevenue } from '../src/worker/services/revenue';

describe('splitRevenue', () => {
  it('gives everything to the owner at 100%', () => {
    expect(splitRevenue(19000, 100)).toEqual({ owner: 19000, other: 0 });
  });
  it('splits 70/30 exactly', () => {
    expect(splitRevenue(30000, 70)).toEqual({ owner: 21000, other: 9000 });
  });
  it('gives the rounding remainder to the owner so parts always add up', () => {
    const r = splitRevenue(10001, 50);
    expect(r).toEqual({ owner: 5001, other: 5000 });
    for (const pct of [0, 1, 33, 50, 67, 99, 100]) {
      for (const net of [0, 1, 7, 999, 12345, 65000]) {
        const s = splitRevenue(net, pct);
        expect(s.owner + s.other).toBe(net);
        expect(s.owner).toBeGreaterThanOrEqual(0);
        expect(s.other).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it('rejects bad input', () => {
    expect(() => splitRevenue(-1, 50)).toThrow();
    expect(() => splitRevenue(10.5, 50)).toThrow();
    expect(() => splitRevenue(100, 101)).toThrow();
  });
});

describe('allocateDiscount', () => {
  it('returns zeros when there is no discount', () => {
    expect(allocateDiscount([100, 200], 0)).toEqual([0, 0]);
  });
  it('splits proportionally and sums exactly', () => {
    const shares = allocateDiscount([19000, 30000, 32000], 10000);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(10000);
    expect(shares).toEqual([2346, 3704, 3950]);
  });
  it('never exceeds an item price', () => {
    const prices = [1, 1, 1];
    const shares = allocateDiscount(prices, 3);
    shares.forEach((s, i) => expect(s).toBeLessThanOrEqual(prices[i]!));
  });
  it('rejects a discount larger than the total', () => {
    expect(() => allocateDiscount([100], 101)).toThrow();
  });
});

describe('buildRevenueRecords', () => {
  it('creates one row per partner with a non-zero share', () => {
    const rows = buildRevenueRecords([
      { orderItemId: 'i1', ownerPartnerId: 'partner_lightroom', netMmk: 19000, ruleId: 'r', ownerSharePct: 100 },
      { orderItemId: 'i2', ownerPartnerId: 'partner_resolve', netMmk: 30000, ruleId: 'r', ownerSharePct: 80 },
    ]);
    expect(rows).toEqual([
      { orderItemId: 'i1', partnerId: 'partner_lightroom', amountMmk: 19000, ruleId: 'r' },
      { orderItemId: 'i2', partnerId: 'partner_resolve', amountMmk: 24000, ruleId: 'r' },
      { orderItemId: 'i2', partnerId: 'partner_lightroom', amountMmk: 6000, ruleId: 'r' },
    ]);
  });
});
