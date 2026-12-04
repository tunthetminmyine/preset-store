// Dashboard API client. Every change sends X-Preset-Admin: 1 (the server refuses changes without it).

export class AdminError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

async function req<T>(path: string, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = { accept: 'application/json' };
  if (method !== 'GET') headers['x-preset-admin'] = '1';
  let body: BodyInit | undefined;
  if (init.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.json);
  } else if (init.form) body = init.form;
  let res: Response;
  try {
    res = await fetch(`/admin/api${path}`, { method, headers, body, credentials: 'same-origin' });
  } catch {
    throw new AdminError('NETWORK', 'Network error — check your connection.', 0);
  }
  const data = (await res.json().catch(() => null)) as { ok: true; data: T } | { ok: false; error: { code: string; message: string } } | null;
  if (!data) throw new AdminError('BAD_RESPONSE', `Unexpected response (${res.status}). If you were signed out, reload the page.`, res.status);
  if (!data.ok) throw new AdminError(data.error.code, data.error.message, res.status);
  return data.data;
}

export type Role = 'owner' | 'partner' | 'viewer';
export type PayStatus = 'pending_verification' | 'approved' | 'rejected';

export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  partnerId: string | null;
}

export interface Stats {
  pendingOrders: number;
  today: { orders: number; salesMmk: number };
  month: { orders: number; salesMmk: number };
  failedEmails: number;
  storage: { usedBytes: number; limitBytes: number };
}

export interface OrderRow {
  id: string;
  publicNo: string;
  customerName: string;
  customerEmail: string;
  totalMmk: number;
  paymentStatus: PayStatus;
  fulfillmentStatus: string;
  createdAt: string;
  isSample: boolean;
  txnRef: string;
  items: string;
}

export interface OrderDetail {
  order: {
    id: string;
    publicNo: string;
    customerName: string;
    customerEmail: string;
    lang: 'en' | 'my';
    subtotalMmk: number;
    discountMmk: number;
    totalMmk: number;
    paymentStatus: PayStatus;
    fulfillmentStatus: string;
    createdAt: string;
    isSample: boolean;
    payment: { txnRef: string; amountMmk: number; hasSlip: boolean; decidedAt: string | null; decidedBy: string | null; rejectedReason: string | null };
  };
  items: { id: string; productId: string; name: string; ownerPartnerId: string; listPriceMmk: number; unitPriceMmk: number; discountMmk: number; netMmk: number }[];
  emails: { id: string; kind: string; to: string; status: string; attempts: number; lastError: string | null; createdAt: string; sentAt: string | null }[];
  links: { id: string; expiresAt: string; revokedAt: string | null; createdAt: string; downloads: number }[];
  downloads: { fileName: string; count: number }[];
  history: { actor: string; action: string; details: Record<string, unknown>; at: string }[];
}

export interface Translation {
  name: string;
  tagline: string;
  description: string;
  compatibility: string;
  includes: string[];
}

export interface AdminProduct {
  id: string;
  slug: string;
  platform: 'lightroom' | 'resolve';
  ownerPartnerId: string;
  priceMmk: number;
  salePriceMmk: number | null;
  status: 'draft' | 'active' | 'archived';
  isBundle: boolean;
  featured: boolean;
  sortOrder: number;
  accent: string;
  fileFormats: string[];
  isSample: boolean;
  updatedAt: string;
  en: Translation | null;
  my: Translation | null;
  images: { id: string; url: string; beforeUrl: string | null; uploaded: boolean }[];
  files: { id: string; fileName: string; sizeBytes: number; createdAt: string }[];
  bundleItems: string[];
  sold: number;
  salesMmk: number;
}

export type ProductInput = Omit<AdminProduct, 'id' | 'isSample' | 'updatedAt' | 'images' | 'files' | 'sold' | 'salesMmk' | 'en' | 'my'> & {
  en: Translation;
  my: Partial<Translation>;
};

export interface Partner {
  id: string;
  name: string;
  email: string | null;
}

export interface Settings {
  kbzpay: { accountName: string; phone: string; hasQr: boolean };
  downloads: { linkDays: number; maxPerFile: number };
  telegram: { chatLinked: boolean };
  partners: Partner[];
  revenueRules: { id: string; name: string; ownerSharePct: number; effectiveFrom: string }[];
}

export interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  partnerId: string | null;
  telegram: boolean;
  isActive: boolean;
}

export interface Report {
  from: string;
  to: string;
  includeSamples: boolean;
  orders: { approved: number; pending: number; rejected: number; salesMmk: number };
  partners: { partnerId: string; name: string; revenueMmk: number; expensesPaidMmk: number; expenseShareMmk: number; profitMmk: number; expenseBalanceMmk: number }[];
  products: { productId: string; name: string; ownerPartnerId: string; sold: number; netMmk: number }[];
  expenses: { id: string; spentOn: string; description: string; amountMmk: number; paidByPartnerId: string; split: 'equal' | 'payer_only' }[];
}

const enc = encodeURIComponent;

export const admin = {
  me: () => req<{ admin: Me }>('/me'),
  stats: () => req<Stats>('/stats'),
  orders: (p: { status?: string; q?: string; offset?: number }) =>
    req<{ orders: OrderRow[]; total: number }>(`/orders?status=${enc(p.status ?? '')}&q=${enc(p.q ?? '')}&offset=${p.offset ?? 0}&limit=50`),
  order: (id: string) => req<OrderDetail>(`/orders/${enc(id)}`),
  slipUrl: (id: string) => `/admin/api/orders/${enc(id)}/slip`,
  approve: (id: string) => req<{ status: string }>(`/orders/${enc(id)}/approve`, { method: 'POST' }),
  reject: (id: string, reason: string) => req<{ status: string }>(`/orders/${enc(id)}/reject`, { method: 'POST', json: { reason } }),
  changeEmail: (id: string, email: string) => req<{ email: string }>(`/orders/${enc(id)}/email`, { method: 'PUT', json: { email } }),
  resend: (id: string) => req<{ queued: boolean }>(`/orders/${enc(id)}/resend`, { method: 'POST' }),
  retryEmail: (id: string) => req<{ queued: boolean }>(`/emails/${enc(id)}/retry`, { method: 'POST' }),
  failedEmails: () => req<{ emails: { id: string; kind: string; to: string; attempts: number; lastError: string | null; createdAt: string; orderId: string | null; publicNo: string | null }[] }>('/emails/failed'),
  products: () => req<{ products: AdminProduct[] }>('/products'),
  createProduct: (p: ProductInput) => req<{ id: string }>('/products', { method: 'POST', json: p }),
  updateProduct: (id: string, p: ProductInput) => req<{ id: string }>(`/products/${enc(id)}`, { method: 'PUT', json: p }),
  uploadFile: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return req<{ id: string; fileName: string; sizeBytes: number }>(`/products/${enc(id)}/files`, { method: 'POST', form });
  },
  removeFile: (id: string, fileId: string) => req<{ removed: boolean }>(`/products/${enc(id)}/files/${enc(fileId)}`, { method: 'DELETE' }),
  uploadImage: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return req<{ id: string; url: string }>(`/products/${enc(id)}/images`, { method: 'POST', form });
  },
  removeImage: (id: string, mediaId: string) => req<{ removed: boolean }>(`/products/${enc(id)}/images/${enc(mediaId)}`, { method: 'DELETE' }),
  uploadBefore: (id: string, mediaId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return req<{ beforeUrl: string }>(`/products/${enc(id)}/images/${enc(mediaId)}/before`, { method: 'POST', form });
  },
  removeBefore: (id: string, mediaId: string) => req<{ removed: boolean }>(`/products/${enc(id)}/images/${enc(mediaId)}/before`, { method: 'DELETE' }),
  coverImage: (id: string, mediaId: string) => req<{ cover: string }>(`/products/${enc(id)}/images/${enc(mediaId)}/cover`, { method: 'POST' }),
  settings: () => req<Settings>('/settings'),
  saveSettings: (s: { kbzpayAccountName: string; kbzpayPhone: string; downloadLinkDays: number; downloadMaxPerFile: number }) =>
    req<{ saved: boolean }>('/settings', { method: 'PUT', json: s }),
  uploadQr: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return req<{ saved: boolean }>('/settings/kbzpay-qr', { method: 'POST', form });
  },
  savePartner: (id: string, p: { name: string; email: string }) => req<{ saved: boolean }>(`/partners/${enc(id)}`, { method: 'PUT', json: p }),
  addRevenueRule: (r: { ownerSharePct: number; effectiveFrom: string; name: string }) => req<{ id: string }>('/revenue-rules', { method: 'POST', json: r }),
  admins: () => req<{ admins: AdminUserRow[] }>('/admins'),
  addAdmin: (a: Omit<AdminUserRow, 'id' | 'telegram'>) => req<{ id: string }>('/admins', { method: 'POST', json: a }),
  saveAdmin: (id: string, a: Omit<AdminUserRow, 'id' | 'telegram'>) => req<{ saved: boolean }>(`/admins/${enc(id)}`, { method: 'PUT', json: a }),
  report: (from: string, to: string, samples: boolean) => req<{ report: Report }>(`/reports?from=${from}&to=${to}&samples=${samples ? 1 : 0}`),
  csvUrl: (from: string, to: string, samples: boolean) => `/admin/api/reports/orders.csv?from=${from}&to=${to}&samples=${samples ? 1 : 0}`,
  addExpense: (e: Omit<Report['expenses'][number], 'id'>) => req<{ id: string }>('/expenses', { method: 'POST', json: e }),
  removeExpense: (id: string) => req<{ removed: boolean }>(`/expenses/${enc(id)}`, { method: 'DELETE' }),
};

// ── Formatting helpers ──
export const mmk = (n: number) => `${n.toLocaleString('en-US')} MMK`;
export function when(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Yangon', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
export function yangonToday(): string {
  return new Date(Date.now() + 390 * 60000).toISOString().slice(0, 10);
}
export const PARTNER_LABEL: Record<string, string> = { partner_lightroom: 'Lightroom', partner_resolve: 'Resolve' };
export const REJECT_REASONS: Record<string, string> = {
  amt: 'Amount does not match · ငွေပမာဏ မကိုက်',
  nrc: 'Payment not received · ငွေ မဝင်',
  dup: 'Duplicate / reused slip · Slip ထပ်',
  oth: 'Other problem · အခြား',
};
