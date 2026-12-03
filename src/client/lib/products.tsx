// Loads the catalogue from the API once and shares it with every page.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Product } from '../../shared/types';
import { api } from './api';

type Status = 'loading' | 'ready' | 'error';

interface ProductsValue {
  status: Status;
  products: Product[];
  bySlug: (slug: string) => Product | undefined;
  byId: (id: string) => Product | undefined;
  retry: () => void;
}

const ProductsContext = createContext<ProductsValue | null>(null);

export function ProductsProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [products, setProducts] = useState<Product[]>([]);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    api
      .products()
      .then((d) => {
        if (cancelled) return;
        setProducts(d.products);
        setStatus('ready');
      })
      .catch(() => !cancelled && setStatus('error'));
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const value = useMemo<ProductsValue>(() => {
    const slugMap = new Map(products.map((p) => [p.slug, p]));
    const idMap = new Map(products.map((p) => [p.id, p]));
    return { status, products, bySlug: (s) => slugMap.get(s), byId: (i) => idMap.get(i), retry };
  }, [status, products, retry]);

  return <ProductsContext.Provider value={value}>{children}</ProductsContext.Provider>;
}

export function useProducts(): ProductsValue {
  const ctx = useContext(ProductsContext);
  if (!ctx) throw new Error('useProducts must be used inside ProductsProvider');
  return ctx;
}
