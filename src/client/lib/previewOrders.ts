// PREVIEW ONLY (Phase 2): orders are saved in this browser so the order-status page can be shown.
// Phase 4 replaces this with POST /api/orders and GET /api/orders/:id.
import type { Localized } from '../../shared/types';

export interface PreviewOrder {
  id: string;
  publicNo: string;
  email: string;
  totalMmk: number;
  items: { name: Localized; priceMmk: number }[];
  createdAt: string;
}

const KEY = 'ps_preview_orders';

function readAll(): Record<string, PreviewOrder> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PreviewOrder>) : {};
  } catch {
    return {};
  }
}

function randomId(len: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
}

export function savePreviewOrder(order: Omit<PreviewOrder, 'id' | 'publicNo' | 'createdAt'>): PreviewOrder {
  const all = readAll();
  const full: PreviewOrder = {
    ...order,
    id: randomId(16),
    publicNo: `PS-${String(Object.keys(all).length + 1).padStart(6, '0')}`,
    createdAt: new Date().toISOString(),
  };
  all[full.id] = full;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
  return full;
}

export function getPreviewOrder(id: string): PreviewOrder | undefined {
  return readAll()[id];
}
