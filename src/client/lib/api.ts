// Small typed wrapper around the Worker API ({ ok, data } | { ok: false, error }).
import type { CartTotals } from '../../shared/pricing';
import type { Product } from '../../shared/types';

export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers } });
  } catch {
    throw new ApiRequestError('NETWORK', 'Network error', 0);
  }
  const body = (await res.json().catch(() => null)) as { ok: true; data: T } | { ok: false; error: { code: string; message: string } } | null;
  if (!body) throw new ApiRequestError('BAD_RESPONSE', 'Unexpected response', res.status);
  if (!body.ok) throw new ApiRequestError(body.error.code, body.error.message, res.status);
  return body.data;
}

export interface QuoteResponse {
  lines: { productId: string; listPriceMmk: number; unitPriceMmk: number }[];
  totals: CartTotals;
}

export const api = {
  products: () => request<{ products: Product[] }>('/api/products'),
  quote: (productIds: string[]) => request<QuoteResponse>('/api/cart/quote', { method: 'POST', body: JSON.stringify({ productIds }) }),
};
