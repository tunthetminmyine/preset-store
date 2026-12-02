import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Product } from '../../shared/types';
import { cartTotals } from '../../shared/pricing';
import type { CartTotals } from '../../shared/pricing';
import { findProductById } from '../data/sampleProducts';

const STORAGE_KEY = 'ps_cart';

function load(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    // Keep only IDs of products that still exist; drop duplicates.
    return [...new Set(parsed.filter((x): x is string => typeof x === 'string' && !!findProductById(x)))];
  } catch {
    return [];
  }
}

interface CartValue {
  ids: string[];
  products: Product[];
  totals: CartTotals;
  has: (id: string) => boolean;
  add: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

const CartContext = createContext<CartValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<string[]>(load);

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
    const products = ids.map(findProductById).filter((p): p is Product => !!p);
    return {
      ids,
      products,
      totals: cartTotals(products.map((p) => ({ id: p.id, priceMmk: p.priceMmk, salePriceMmk: p.salePriceMmk }))),
      has: (id) => ids.includes(id),
      add,
      remove,
      clear,
    };
  }, [ids, add, remove, clear]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
