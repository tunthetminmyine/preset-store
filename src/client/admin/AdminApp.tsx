// The admin dashboard (/admin). Protected by Cloudflare Access in production; the API checks again.
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Link, matchPath, RouterProvider, useRouter } from '../lib/router';
import { admin } from './api';
import { MeContext } from './me';
import { HomePage } from './pages/HomePage';
import { OrderDetailPage } from './pages/OrderDetailPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProductEditPage } from './pages/ProductEditPage';
import { ProductsPage } from './pages/ProductsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { Loading, useLoad } from './ui';

const NAV = [
  { to: '/admin', label: 'Home', my: 'ပင်မ' },
  { to: '/admin/orders', label: 'Orders', my: 'အော်ဒါ' },
  { to: '/admin/products', label: 'Products', my: 'ပစ္စည်း' },
  { to: '/admin/reports', label: 'Reports', my: 'စာရင်း' },
  { to: '/admin/settings', label: 'Settings', my: 'ဆက်တင်' },
];

function page(path: string): ReactNode {
  if (path === '/admin') return <HomePage />;
  if (path === '/admin/orders') return <OrdersPage />;
  const o = matchPath('/admin/orders/:id', path);
  if (o?.id) return <OrderDetailPage id={o.id} />;
  if (path === '/admin/products') return <ProductsPage />;
  if (path === '/admin/products/new') return <ProductEditPage id={null} />;
  const p = matchPath('/admin/products/:id', path);
  if (p?.id) return <ProductEditPage id={p.id} />;
  if (path === '/admin/reports') return <ReportsPage />;
  if (path === '/admin/settings') return <SettingsPage />;
  return <p className="py-10 text-center text-mute">Page not found.</p>;
}

function Shell() {
  const { pathname } = useRouter();
  const path = pathname.replace(/\/+$/, '') || '/admin';
  const me = useLoad(() => admin.me(), []);

  useEffect(() => {
    document.title = 'Dashboard — Preset Store';
    document.documentElement.lang = 'en';
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  if (me.loading && !me.data) return <Loading />;
  if (me.error || !me.data) {
    return (
      <div className="mx-auto max-w-md px-6 py-24 text-center">
        <h1 className="mb-3 text-xl font-semibold">Can’t open the dashboard</h1>
        <p className="mb-6 text-sm text-mute">{me.error}</p>
        <a className="btn btn-ghost" href="/admin">Try again</a>
      </div>
    );
  }
  const user = me.data.admin;
  const active = (to: string) => (to === '/admin' ? path === '/admin' : path.startsWith(to));

  return (
    <MeContext.Provider value={user}>
      <div className="min-h-dvh md:flex">
        <aside className="border-b border-line bg-ink-2 md:sticky md:top-0 md:h-dvh md:w-56 md:shrink-0 md:border-r md:border-b-0">
          <div className="flex items-center justify-between px-5 py-4 md:block">
            <Link to="/admin" className="flex items-center gap-2.5">
              <img src="/logo-mark.png" alt="" width="14" height="24" className="h-6 w-auto" />
              <span>
              <span className="block font-display text-xl">Preset Store</span>
              <span className="block text-xs text-mute">Dashboard</span>
              </span>
            </Link>
            <a href="/" className="text-xs text-mute hover:text-paper md:mt-2 md:inline-block">View shop ↗</a>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:px-3">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className={`whitespace-nowrap rounded-xl px-3 py-2 text-sm transition ${active(n.to) ? 'bg-ink-3 text-paper' : 'text-mute hover:text-paper'}`}
              >
                {n.label} <span className="font-my text-xs text-dim">{n.my}</span>
              </Link>
            ))}
          </nav>
          <div className="hidden px-5 py-4 text-xs text-mute md:absolute md:bottom-0 md:block">
            {user.name} · {user.role}
            <br />
            <span className="text-dim">{user.email}</span>
          </div>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
          <div className="mx-auto max-w-6xl">{page(path)}</div>
        </main>
      </div>
    </MeContext.Provider>
  );
}

export default function AdminApp() {
  return (
    <RouterProvider>
      <Shell />
    </RouterProvider>
  );
}
