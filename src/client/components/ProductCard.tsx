import type { Product } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import { Link } from '../lib/router';
import { Price } from './Price';
import { PlatformTag } from './PlatformTag';

export function ProductCard({ product }: { product: Product }) {
  const { t, l } = useI18n();
  const onSale = product.salePriceMmk !== undefined && product.salePriceMmk < product.priceMmk;
  return (
    <Link to={`/products/${product.slug}`} className="group block">
      <div className="relative aspect-[3/2] overflow-hidden rounded-2xl bg-ink-2">
        {product.images[0] ? (
          <img
            src={product.images[0]}
            alt={l(product.name)}
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="absolute inset-0" style={{ background: `radial-gradient(120% 90% at 30% 20%, ${product.accent}55, transparent 60%), #15130f` }} aria-hidden="true" />
        )}
        {/* Hover shows the REAL "before" photo when the seller uploaded one. */}
        {product.beforeImages?.[0] && (
          <img
            src={product.beforeImages[0]}
            alt=""
            aria-hidden="true"
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-500 group-hover:opacity-100"
          />
        )}
        <div className="absolute top-3 left-3 flex gap-1.5">
          {product.isBundle && <span className="rounded-full bg-paper px-2.5 py-0.5 text-xs font-medium text-ink">{t('product.bundle')}</span>}
          {onSale && <span className="rounded-full bg-amber px-2.5 py-0.5 text-xs font-medium text-ink">{t('product.sale')}</span>}
        </div>
        {product.isSample && (
          <span className="absolute right-3 bottom-3 rounded-full bg-ink/70 px-2.5 py-0.5 text-[11px] text-mute backdrop-blur">
            {t('common.sampleBadge')}
          </span>
        )}
      </div>
      <div className="mt-4">
        <PlatformTag platform={product.platform} />
        <h3 className="mt-1 text-lg leading-snug font-medium text-paper group-hover:text-amber">{l(product.name)}</h3>
        <p className="mt-1 line-clamp-2 text-sm text-mute">{l(product.tagline)}</p>
        <div className="mt-2.5">
          <Price priceMmk={product.priceMmk} salePriceMmk={product.salePriceMmk} />
        </div>
      </div>
    </Link>
  );
}
