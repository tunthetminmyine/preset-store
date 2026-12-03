import type { Platform } from '../../shared/types';
import { ProductCard } from '../components/ProductCard';
import { CatalogueGate } from '../components/CatalogueGate';
import { useProducts } from '../lib/products';
import { useI18n } from '../lib/i18n';
import { Link } from '../lib/router';

export function ShopPage({ platform }: { platform?: Platform }) {
  const { t } = useI18n();
  const { products: all } = useProducts();
  const products = all.filter((p) => !platform || p.platform === platform);
  const key = platform ?? 'all';

  const tabs: { to: string; label: string; active: boolean }[] = [
    { to: '/shop', label: t('collection.filterAll'), active: !platform },
    { to: '/shop/lightroom', label: t('nav.lightroom'), active: platform === 'lightroom' },
    { to: '/shop/resolve', label: t('nav.resolve'), active: platform === 'resolve' },
  ];

  return (
    <section className="mx-auto max-w-6xl px-5 pt-14">
      <h1 className="font-display text-4xl text-paper sm:text-5xl">{t(`collection.${key}`)}</h1>
      <p className="mt-3 max-w-xl text-mute">{t(`collection.${key}Intro`)}</p>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
        <div className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <Link
              key={tab.to}
              to={tab.to}
              aria-current={tab.active ? 'page' : undefined}
              className={`rounded-full px-4 py-1.5 text-sm transition-colors ${tab.active ? 'bg-paper text-ink' : 'border border-line text-mute hover:text-paper'}`}
            >
              {tab.label}
            </Link>
          ))}
        </div>
        <span className="text-sm text-dim">{t('collection.count', { n: products.length })}</span>
      </div>

      <CatalogueGate>
      {products.length === 0 ? (
        <p className="py-20 text-center text-mute">{t('collection.empty')}</p>
      ) : (
        <div className="mt-10 grid gap-x-6 gap-y-14 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      )}
      </CatalogueGate>
    </section>
  );
}
