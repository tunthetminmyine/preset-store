import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Product } from '../../shared/types';
import { cartTotals } from '../../shared/pricing';
import type { CartTotals } from '../../shared/pricing';
import { useProducts } from './products';

const STORAGE_KEY = 'ps_cart';

function load(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length <= 64))].slice(0, 50);
  } catch {
    return [];
  }
}

interface CartValue {
  ids: string[];
  products: Product[];
  /** Display-only totals. The amount to pay always comes from the server (POST /api/cart/quote). */
  totals: CartTotals;
  has: (id: string) => boolean;
  add: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

const CartContext = createContext<CartValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const { status, byId } = useProducts();
  const [ids, setIds] = useState<string[]>(load);

  // Once the catalogue has loaded, drop products that no longer exist.
  useEffect(() => {
    if (status === 'ready') setIds((cur) => (cur.every((id) => byId(id)) ? cur : cur.filter((id) => byId(id))));
  }, [status, byId]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
    } catch {
      /* ignore */
    }
  }, [ids]);

  const add = useCallback((id: string) => setIds((cur) => (cur.includes(id) ? cur : [...cur, id])), []);
  const remove = useCallback((id: string) => setIds((cur) => cur.filter((x) => x !== id)), []);
  const clear = useCallback(() => setIds([]), []);

  const value = useMemo<CartValue>(() => {
    const products = ids.map(byId).filter((p): p is Product => !!p);
    return {
      ids,
      products,
      totals: cartTotals(products.map((p) => ({ id: p.id, priceMmk: p.priceMmk, salePriceMmk: p.salePriceMmk }))),
      has: (id) => ids.includes(id),
      add,
      remove,
      clear,
    };
  }, [ids, byId, add, remove, clear]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
