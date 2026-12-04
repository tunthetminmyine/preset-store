import { useEffect, useState } from 'react';
import { formatMmk } from '../../shared/pricing';
import { BeforeAfter } from '../components/BeforeAfter';
import { PlatformTag } from '../components/PlatformTag';
import { Price } from '../components/Price';
import { ProductCard } from '../components/ProductCard';
import { storeConfig } from '../config';
import { CatalogueGate } from '../components/CatalogueGate';
import { useProducts } from '../lib/products';
import { useCart } from '../lib/cart';
import { useI18n } from '../lib/i18n';
import { Link } from '../lib/router';
import { NotFoundPage } from './NotFoundPage';

export function ProductPage({ slug }: { slug: string }) {
  const { t, l } = useI18n();
  const cart = useCart();
  const { status, products, bySlug } = useProducts();
  const product = bySlug(slug);
  const [active, setActive] = useState(0);

  useEffect(() => {
    setActive(0);
    if (product) document.title = `${l(product.name)} — ${storeConfig.storeName}`;
  }, [product, l]);

  if (status !== 'ready') return <CatalogueGate>{null}</CatalogueGate>;
  if (!product) return <NotFoundPage message={t('product.notFound')} />;

  const inCart = cart.has(product.id);
  const saving = product.salePriceMmk !== undefined && product.salePriceMmk < product.priceMmk ? product.priceMmk - product.salePriceMmk : 0;
  const related = products.filter((p) => p.platform === product.platform && p.id !== product.id).slice(0, 3);

  return (
    <>
      <section className="mx-auto grid max-w-6xl gap-10 px-5 pt-10 lg:grid-cols-[1.35fr_1fr] lg:gap-14">
        {/* Media */}
        <div>
          {product.images[active] && product.beforeImages?.[active] ? (
            <BeforeAfter key={product.images[active]} src={product.images[active]} beforeSrc={product.beforeImages[active]!} alt={l(product.name)} className="aspect-[3/2]" />
          ) : product.images[active] ? (
            <img src={product.images[active]} alt={l(product.name)} className="aspect-[3/2] w-full rounded-2xl bg-ink-2 object-cover" />
          ) : (
            <div className="aspect-[3/2] w-full rounded-2xl" style={{ background: `radial-gradient(120% 90% at 30% 20%, ${product.accent}55, transparent 60%), #15130f` }} aria-hidden="true" />
          )}
          <div className="mt-3 flex items-center justify-between gap-3">
            <div className="flex gap-2">
              {product.images.map((src, i) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setActive(i)}
                  aria-label={`Image ${i + 1}`}
                  aria-pressed={i === active}
                  className={`h-14 w-20 overflow-hidden rounded-lg border-2 transition-colors ${i === active ? 'border-amber' : 'border-transparent opacity-60 hover:opacity-100'}`}
                >
                  <img src={src} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
            {product.beforeImages?.[active] && <p className="text-right text-xs text-dim">{t('product.dragHint')}</p>}
          </div>
        </div>

        {/* Details */}
        <div className="lg:pt-2">
          <PlatformTag platform={product.platform} />
          <h1 className="font-display mt-2 text-4xl leading-tight text-paper sm:text-5xl">{l(product.name)}</h1>
          <p className="mt-3 text-mute">{l(product.tagline)}</p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Price priceMmk={product.priceMmk} salePriceMmk={product.salePriceMmk} large />
            {saving > 0 && (
              <span className="rounded-full bg-amber/15 px-2.5 py-0.5 text-xs text-amber">{t('product.save', { amount: formatMmk(saving) })}</span>
            )}
          </div>

          <div className="mt-7 flex flex-wrap gap-3">
            {inCart ? (
              <>
                <span className="btn border border-ok/40 text-ok">✓ {t('product.inCart')}</span>
                <Link to="/cart" className="btn btn-primary">
                  {t('product.goToCart')}
                </Link>
              </>
            ) : (
              <button type="button" className="btn btn-primary w-full sm:w-auto" onClick={() => cart.add(product.id)}>
                {t('product.addToCart')}
              </button>
            )}
          </div>
          <p className="mt-3 text-xs text-dim">{t('product.delivery')}</p>

          <p className="mt-8 leading-relaxed text-paper/85">{l(product.description)}</p>

          <dl className="mt-8 divide-y divide-line border-y border-line text-sm">
            <div className="py-4">
              <dt className="eyebrow mb-2">{t('product.includes')}</dt>
              <dd>
                <ul className="space-y-1.5">
                  {product.includes.map((inc) => (
                    <li key={inc.en} className="flex gap-2.5 text-paper/85">
                      <span className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-amber" aria-hidden="true" />
                      {l(inc)}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
            <div className="py-4">
              <dt className="eyebrow mb-2">{t('product.compatibility')}</dt>
              <dd className="text-paper/85">{l(product.compatibility)}</dd>
            </div>
            <div className="py-4">
              <dt className="eyebrow mb-2">{t('product.formats')}</dt>
              <dd className="flex flex-wrap gap-2">
                {product.fileFormats.map((f) => (
                  <span key={f} className="rounded-md border border-line px-2 py-0.5 font-mono text-xs text-mute">
                    .{f.toLowerCase()}
                  </span>
                ))}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {related.length > 0 && (
        <section className="mx-auto mt-24 max-w-6xl px-5">
          <h2 className="font-display text-3xl text-paper">{t('product.related')}</h2>
          <div className="mt-8 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
