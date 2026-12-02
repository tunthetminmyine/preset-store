// Pricing helpers. All money is integer MMK (no decimals).
// The browser uses these for display only; from Phase 3 the Worker recomputes the same totals
// from the database and ignores any price sent by the browser.

export interface PricedItem {
  id: string;
  priceMmk: number;
  salePriceMmk?: number;
}

export function unitPrice(item: PricedItem): number {
  const sale = item.salePriceMmk;
  if (sale !== undefined && Number.isInteger(sale) && sale >= 0 && sale < item.priceMmk) return sale;
  return item.priceMmk;
}

export interface CartTotals {
  subtotalMmk: number; // sum of regular prices
  discountMmk: number; // savings from sale prices
  totalMmk: number;
  itemCount: number;
}

/** Digital goods: each product counts once, duplicates are ignored. */
export function cartTotals(items: PricedItem[]): CartTotals {
  const seen = new Set<string>();
  let subtotal = 0;
  let total = 0;
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    if (!Number.isInteger(item.priceMmk) || item.priceMmk < 0) {
      throw new Error(`Invalid price for ${item.id}`);
    }
    subtotal += item.priceMmk;
    total += unitPrice(item);
  }
  return { subtotalMmk: subtotal, discountMmk: subtotal - total, totalMmk: total, itemCount: seen.size };
}

/** "25,000 Ks" — Western digits are the norm for prices in Myanmar e-commerce. */
export function formatMmk(amount: number): string {
  return `${Math.round(amount).toLocaleString('en-US')} Ks`;
}
