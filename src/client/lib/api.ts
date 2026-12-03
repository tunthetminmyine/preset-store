// Small typed wrapper around the Worker API ({ ok, data } | { ok: false, error }).
import type { CartTotals } from '../../shared/pricing';
import type { FulfillmentStatus, PaymentStatus, Product } from '../../shared/types';

export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  const jsonBody = typeof init?.body === 'string';
  try {
    res = await fetch(path, { ...init, headers: { accept: 'application/json', ...(jsonBody ? { 'content-type': 'application/json' } : {}), ...init?.headers } });
  } catch {
    throw new ApiRequestError('NETWORK', 'Network error', 0);
  }
  const body = (await res.json().catch(() => null)) as
    | { ok: true; data: T }
    | { ok: false; error: { code: string; message: string; fields?: Record<string, string> } }
    | null;
  if (!body) throw new ApiRequestError('BAD_RESPONSE', 'Unexpected response', res.status);
  if (!body.ok) throw new ApiRequestError(body.error.code, body.error.message, res.status, body.error.fields);
  return body.data;
}

export interface QuoteResponse {
  lines: { productId: string; listPriceMmk: number; unitPriceMmk: number }[];
  totals: CartTotals;
}

export interface PublicSettings {
  kbzpay: { accountName: string; phone: string; hasQr: boolean };
  turnstileSiteKey: string;
  maxSlipBytes: number;
}

export interface CreatedOrder {
  id: string;
  publicNo: string;
  totalMmk: number;
}

export interface PublicOrder {
  publicNo: string;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  emailMasked: string;
  totalMmk: number;
  createdAt: string;
  items: { productId: string; name: string; priceMmk: number }[];
}

export const api = {
  products: () => request<{ products: Product[] }>('/api/products'),
  quote: (productIds: string[]) => request<QuoteResponse>('/api/cart/quote', { method: 'POST', body: JSON.stringify({ productIds }) }),
  settings: () => request<PublicSettings>('/api/settings/public'),
  createOrder: (form: FormData) => request<CreatedOrder>('/api/orders', { method: 'POST', body: form }),
  order: (id: string) => request<{ order: PublicOrder }>(`/api/orders/${encodeURIComponent(id)}`),
};
