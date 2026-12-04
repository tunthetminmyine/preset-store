import { BeforeAfter } from '../components/BeforeAfter';
import { ProductCard } from '../components/ProductCard';
import { CatalogueGate } from '../components/CatalogueGate';
import { useProducts } from '../lib/products';
import { useI18n } from '../lib/i18n';
import { Link } from '../lib/router';

export function HomePage() {
  const { t, tr, l } = useI18n();
  const { products } = useProducts();
  const featured = products.filter((p) => p.featured).slice(0, 4);
  // Hero: a real before/after if any product has one, otherwise a real product photo, otherwise nothing.
  const ordered = [...featured, ...products];
  const heroBA = ordered.find((p) => p.images[0] && p.beforeImages?.[0]);
  const heroImg = heroBA ?? ordered.find((p) => p.images[0]);
  const coverOf = (platform: 'lightroom' | 'resolve') => products.find((p) => p.platform === platform && p.images[0])?.images[0];
  const steps = tr<{ title: string; body: string }[]>('home.steps');
  const trust = tr<string[]>('home.trust');

  return (
    <>
      {/* Hero */}
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pt-14 pb-20 md:grid-cols-[1.05fr_1fr] md:pt-24">
        <div>
          <p className="eyebrow">{t('home.eyebrow')}</p>
          <h1 className="font-display mt-5 text-5xl leading-[1.02] tracking-tight text-paper sm:text-6xl lg:text-7xl">
            {t('home.title')}
          </h1>
          <p className="mt-6 max-w-md text-base text-mute sm:text-lg">{t('home.subtitle')}</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link to="/shop" className="btn btn-primary">
              {t('home.ctaShop')}
            </Link>
            <Link to="/how-to-buy" className="btn btn-ghost">
              {t('home.ctaHow')}
            </Link>
          </div>
          <ul className="mt-10 space-y-2 text-sm text-mute">
            {trust.map((item) => (
              <li key={item} className="flex items-center gap-2.5">
                <span className="h-1 w-4 rounded-full bg-amber" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </div>
        {heroImg && (
          <div>
            {heroBA ? (
              <BeforeAfter src={heroBA.images[0]!} beforeSrc={heroBA.beforeImages[0]!} alt={l(heroBA.name)} className="aspect-[4/3] shadow-2xl shadow-black/50" />
            ) : (
              <img src={heroImg.images[0]} alt={l(heroImg.name)} className="aspect-[4/3] w-full rounded-2xl object-cover shadow-2xl shadow-black/50" />
            )}
            <p className="mt-3 text-center text-xs text-dim">
              <Link to={`/products/${heroImg.slug}`} className="hover:text-paper">
                {l(heroImg.name)}
              </Link>
              {heroBA && <> · {t('product.dragHint')}</>}
            </p>
          </div>
        )}
      </section>

      {/* Featured */}
      <section className="mx-auto max-w-6xl px-5">
        <div className="flex items-end justify-between gap-4">
          <h2 className="font-display text-3xl text-paper sm:text-4xl">{t('home.featured')}</h2>
          <Link to="/shop" className="text-sm text-mute hover:text-paper">
            {t('home.viewAll')} →
          </Link>
        </div>
        <CatalogueGate>
          <div className="mt-8 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-4">
            {featured.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </CatalogueGate>
      </section>

      {/* Collections */}
      <section className="mx-auto mt-28 max-w-6xl px-5">
        <h2 className="font-display text-3xl text-paper sm:text-4xl">{t('home.collections')}</h2>
        <div className="mt-8 grid gap-5 md:grid-cols-2">
          {[
            { to: '/shop/lightroom', img: coverOf('lightroom'), tint: '#e8a756', title: t('home.lightroomTitle'), body: t('home.lightroomBody'), dot: 'bg-amber' },
            { to: '/shop/resolve', img: coverOf('resolve'), tint: '#3fb6a8', title: t('home.resolveTitle'), body: t('home.resolveBody'), dot: 'bg-teal' },
          ].map((c) => (
            <Link key={c.to} to={c.to} className="group relative block aspect-[16/10] overflow-hidden rounded-3xl">
              {c.img ? (
                <img src={c.img} alt="" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
              ) : (
                <div className="absolute inset-0" style={{ background: `radial-gradient(110% 90% at 75% 15%, ${c.tint}40, transparent 60%), #15130f` }} aria-hidden="true" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/40 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-7">
                <span className={`mb-3 block h-1.5 w-8 rounded-full ${c.dot}`} aria-hidden="true" />
                <h3 className="font-display text-3xl text-paper">{c.title}</h3>
                <p className="mt-2 max-w-sm text-sm text-paper/75">{c.body}</p>
                <span className="mt-4 inline-block text-sm text-paper underline-offset-4 group-hover:underline">{t('home.explore')} →</span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="mx-auto mt-28 max-w-6xl px-5">
        <h2 className="font-display text-3xl text-paper sm:text-4xl">{t('home.stepsTitle')}</h2>
        <ol className="mt-10 grid gap-px overflow-hidden rounded-3xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.title} className="bg-ink p-7">
              <span className="font-display text-4xl text-amber">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="mt-4 text-lg font-medium text-paper">{s.title}</h3>
              <p className="mt-2 text-sm text-mute">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
