// Server-side price calculation. The browser's prices are only ever used for display.
import { cartTotals, unitPrice } from '../../shared/pricing';
import type { CartTotals } from '../../shared/pricing';
import { getActivePricing } from '../db/products';
import { ApiError } from '../lib/http';

export interface QuoteLine {
  productId: string;
  nameEn: string;
  ownerPartnerId: string;
  listPriceMmk: number;
  unitPriceMmk: number;
}

export interface Quote {
  lines: QuoteLine[];
  totals: CartTotals;
}

export async function quoteCart(db: D1Database, productIds: string[]): Promise<Quote> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) throw new ApiError(400, 'CART_EMPTY', 'Your cart is empty.');
  const rows = await getActivePricing(db, ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new ApiError(409, 'PRODUCT_UNAVAILABLE', 'Some products in your cart are no longer available. Please refresh your cart.');
  }
  const lines = ids.map((id): QuoteLine => {
    const r = byId.get(id)!;
    const item = { id, priceMmk: r.price_mmk, ...(r.sale_price_mmk !== null ? { salePriceMmk: r.sale_price_mmk } : {}) };
    return { productId: id, nameEn: r.name_en, ownerPartnerId: r.owner_partner_id, listPriceMmk: r.price_mmk, unitPriceMmk: unitPrice(item) };
  });
  const totals = cartTotals(lines.map((l) => ({ id: l.productId, priceMmk: l.listPriceMmk, salePriceMmk: l.unitPriceMmk })));
  return { lines, totals };
}
