import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { storeConfig } from '../config';
import { useCart } from '../lib/cart';
import { useI18n } from '../lib/i18n';
import { Link, useRouter } from '../lib/router';

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label={storeConfig.storeName}>
      <svg width="28" height="28" viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="26" cy="32" r="16" fill="var(--color-teal)" opacity="0.95" />
        <circle cx="38" cy="32" r="16" fill="var(--color-amber)" opacity="0.85" style={{ mixBlendMode: 'screen' }} />
      </svg>
      <span className="font-display text-xl tracking-tight text-paper">{storeConfig.storeName}</span>
    </Link>
  );
}

function LanguageToggle() {
  const { lang, setLang } = useI18n();
  return (
    <div className="inline-flex rounded-full border border-line p-0.5 text-xs" role="group" aria-label="Language">
      {(['en', 'my'] as const).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => setLang(code)}
          aria-pressed={lang === code}
          className={`rounded-full px-2.5 py-1 transition-colors ${lang === code ? 'bg-paper text-ink' : 'text-mute hover:text-paper'}`}
        >
          {code === 'en' ? 'EN' : 'မြန်မာ'}
        </button>
      ))}
    </div>
  );
}

function CartButton() {
  const { totals } = useCart();
  const { t } = useI18n();
  return (
    <Link to="/cart" className="relative flex h-10 w-10 items-center justify-center rounded-full border border-line hover:border-paper" aria-label={`${t('nav.cart')} (${totals.itemCount})`}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M5 7h14l-1.2 11.1a2 2 0 0 1-2 1.9H8.2a2 2 0 0 1-2-1.9L5 7Z" stroke="currentColor" strokeWidth="1.6" />
        <path d="M9 7V6a3 3 0 0 1 6 0v1" stroke="currentColor" strokeWidth="1.6" />
      </svg>
      {totals.itemCount > 0 && (
        <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber px-1 text-[11px] font-semibold text-ink tabular-nums">
          {totals.itemCount}
        </span>
      )}
    </Link>
  );
}

const navItems = [
  { to: '/shop', key: 'nav.shop' },
  { to: '/shop/lightroom', key: 'nav.lightroom' },
  { to: '/shop/resolve', key: 'nav.resolve' },
  { to: '/how-to-buy', key: 'nav.howToBuy' },
  { to: '/faq', key: 'nav.faq' },
];

function Header() {
  const { t } = useI18n();
  const { pathname } = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [pathname]);

  return (
    <header className="sticky top-0 z-40 border-b border-line/60 bg-ink/80 backdrop-blur-lg">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5">
        <Logo />
        <nav className="hidden items-center gap-7 text-sm md:flex">
          {navItems.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className={`transition-colors hover:text-paper ${pathname === item.to ? 'text-paper' : 'text-mute'}`}
            >
              {t(item.key)}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2.5">
          <div className="hidden sm:block">
            <LanguageToggle />
          </div>
          <CartButton />
          <button
            type="button"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-line md:hidden"
            aria-expanded={open}
            aria-label={open ? t('nav.close') : t('nav.menu')}
            onClick={() => setOpen((o) => !o)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              {open ? (
                <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              ) : (
                <path d="M4 8h16M4 16h16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              )}
            </svg>
          </button>
        </div>
      </div>
      {open && (
        <nav className="border-t border-line/60 px-5 pt-2 pb-5 md:hidden">
          {navItems.map((item) => (
            <Link key={item.to} to={item.to} className="block border-b border-line/40 py-3.5 text-base text-paper">
              {t(item.key)}
            </Link>
          ))}
          <div className="mt-4">
            <LanguageToggle />
          </div>
        </nav>
      )}
    </header>
  );
}

function Footer() {
  const { t } = useI18n();
  const year = new Date().getFullYear();
  const col = (title: string, links: { to: string; label: string }[]) => (
    <div>
      <h4 className="eyebrow mb-4">{title}</h4>
      <ul className="space-y-2.5 text-sm">
        {links.map((ln) => (
          <li key={ln.to}>
            <Link to={ln.to} className="text-mute hover:text-paper">
              {ln.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <footer className="mt-28 border-t border-line/60">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 sm:grid-cols-2 md:grid-cols-4">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm text-mute">{t('footer.tagline')}</p>
          <a href={`mailto:${storeConfig.supportEmail}`} className="mt-4 inline-block text-sm text-paper hover:text-amber">
            {storeConfig.supportEmail}
          </a>
        </div>
        {col(t('footer.shop'), [
          { to: '/shop/lightroom', label: t('nav.lightroom') },
          { to: '/shop/resolve', label: t('nav.resolve') },
          { to: '/shop', label: t('collection.all') },
        ])}
        {col(t('footer.help'), [
          { to: '/how-to-buy', label: t('nav.howToBuy') },
          { to: '/faq', label: t('nav.faq') },
          { to: '/about', label: t('footer.about') },
          { to: '/contact', label: t('footer.contact') },
        ])}
        {col(t('footer.legal'), [
          { to: '/terms', label: t('footer.terms') },
          { to: '/privacy', label: t('footer.privacy') },
          { to: '/refund', label: t('footer.refund') },
        ])}
      </div>
      <div className="border-t border-line/60">
        <p className="mx-auto max-w-6xl px-5 py-6 text-xs text-dim">
          © {year} {storeConfig.storeName}. {t('footer.rights')}
        </p>
      </div>
    </footer>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="grain flex min-h-dvh flex-col">
      <div className="bg-amber/10 px-5 py-2 text-center text-xs text-amber">{t('common.previewBanner')}</div>
      <Header />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
