import { formatMmk, unitPrice } from '../../shared/pricing';
import { CatalogueGate } from '../components/CatalogueGate';
import { PlatformTag } from '../components/PlatformTag';
import { useProducts } from '../lib/products';
import { useCart } from '../lib/cart';
import { useI18n } from '../lib/i18n';
import { Link } from '../lib/router';

export function CartPage() {
  const { t, l } = useI18n();
  const { ids, products, totals, remove } = useCart();
  const { status } = useProducts();

  if (ids.length > 0 && status !== 'ready') {
    return (
      <section className="mx-auto max-w-4xl px-5 pt-14">
        <h1 className="font-display text-4xl text-paper sm:text-5xl">{t('cart.title')}</h1>
        <CatalogueGate>{null}</CatalogueGate>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-4xl px-5 pt-14">
      <h1 className="font-display text-4xl text-paper sm:text-5xl">{t('cart.title')}</h1>

      {products.length === 0 ? (
        <div className="mt-10 rounded-3xl border border-line p-12 text-center">
          <p className="text-mute">{t('cart.empty')}</p>
          <Link to="/shop" className="btn btn-primary mt-6">
            {t('cart.browse')}
          </Link>
        </div>
      ) : (
        <div className="mt-10 grid gap-10 md:grid-cols-[1fr_300px]">
          <ul className="divide-y divide-line border-y border-line">
            {products.map((p) => (
              <li key={p.id} className="flex gap-4 py-5">
                <Link
                  to={`/products/${p.slug}`}
                  className="h-20 w-28 shrink-0 overflow-hidden rounded-xl"
                  style={p.images[0] ? undefined : { background: `radial-gradient(120% 90% at 30% 20%, ${p.accent}55, transparent 60%), #15130f` }}
                >
                  {p.images[0] && <img src={p.images[0]} alt="" className="h-full w-full object-cover" />}
                </Link>
                <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 sm:flex-row sm:items-start">
                  <div className="min-w-0">
                    <PlatformTag platform={p.platform} />
                    <Link to={`/products/${p.slug}`} className="mt-0.5 block font-medium text-paper hover:text-amber">
                      {l(p.name)}
                    </Link>
                    <button type="button" onClick={() => remove(p.id)} className="mt-1 text-xs text-dim underline-offset-2 hover:text-danger hover:underline">
                      {t('cart.remove')}
                    </button>
                  </div>
                  <div className="text-sm tabular-nums sm:text-right">
                    <span className="text-paper">{formatMmk(unitPrice(p))}</span>
                    {unitPrice(p) < p.priceMmk && <s className="ml-2 text-xs text-dim sm:block">{formatMmk(p.priceMmk)}</s>}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <aside className="h-fit rounded-3xl border border-line bg-ink-2 p-6">
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-mute">{t('cart.subtotal')}</dt>
                <dd className="tabular-nums">{formatMmk(totals.subtotalMmk)}</dd>
              </div>
              {totals.discountMmk > 0 && (
                <div className="flex justify-between text-amber">
                  <dt>{t('cart.discount')}</dt>
                  <dd className="tabular-nums">−{formatMmk(totals.discountMmk)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t border-line pt-3 text-base font-medium">
                <dt>{t('cart.total')}</dt>
                <dd className="tabular-nums">{formatMmk(totals.totalMmk)}</dd>
              </div>
            </dl>
            <Link to="/checkout" className="btn btn-primary mt-6 w-full">
              {t('cart.checkout')}
            </Link>
            <p className="mt-4 text-xs text-dim">{t('cart.digitalNote')}</p>
          </aside>
        </div>
      )}
    </section>
  );
}
