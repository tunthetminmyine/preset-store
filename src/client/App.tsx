import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Layout } from './components/Layout';
import { storeConfig } from './config';
import { CartProvider } from './lib/cart';
import { I18nProvider, useI18n } from './lib/i18n';
import { ProductsProvider } from './lib/products';
import { matchPath, RouterProvider, useRouter } from './lib/router';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { HomePage } from './pages/HomePage';
import { InfoPage } from './pages/InfoPage';
import type { InfoPageKey } from './pages/InfoPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OrderPage } from './pages/OrderPage';
import { ProductPage } from './pages/ProductPage';
import { ShopPage } from './pages/ShopPage';

const infoRoutes: Record<string, InfoPageKey> = {
  '/about': 'about',
  '/how-to-buy': 'howToBuy',
  '/faq': 'faq',
  '/terms': 'terms',
  '/privacy': 'privacy',
  '/refund': 'refund',
  '/contact': 'contact',
};

/** Decide which page to show for a URL. title = null means the page sets its own. */
function resolve(path: string, t: (key: string) => string): { page: ReactNode; title: string | null } {
  if (path === '/') return { page: <HomePage />, title: '' };
  if (path === '/shop') return { page: <ShopPage />, title: t('collection.all') };
  if (path === '/shop/lightroom') return { page: <ShopPage platform="lightroom" />, title: t('collection.lightroom') };
  if (path === '/shop/resolve') return { page: <ShopPage platform="resolve" />, title: t('collection.resolve') };
  if (path === '/cart') return { page: <CartPage />, title: t('cart.title') };
  if (path === '/checkout') return { page: <CheckoutPage />, title: t('checkout.title') };

  const product = matchPath('/products/:slug', path);
  if (product?.slug) return { page: <ProductPage slug={product.slug} />, title: null };

  const order = matchPath('/order/:id', path);
  if (order?.id) return { page: <OrderPage id={order.id} />, title: t('order.statusTitle') };

  const info = infoRoutes[path];
  if (info) return { page: <InfoPage page={info} />, title: t(`pages.${info}.title`) };

  return { page: <NotFoundPage />, title: t('notFound.title') };
}

function Routes() {
  const { pathname } = useRouter();
  const { t } = useI18n();
  const path = pathname.replace(/\/+$/, '') || '/';
  const { page, title } = resolve(path, t);

  useEffect(() => {
    if (title === null) return; // e.g. product pages set their own title
    document.title = title ? `${title} — ${storeConfig.storeName}` : storeConfig.storeName;
  }, [title]);

  return <Layout>{page}</Layout>;
}

export function App() {
  return (
    <I18nProvider>
      <RouterProvider>
        <ProductsProvider>
          <CartProvider>
            <Routes />
          </CartProvider>
        </ProductsProvider>
      </RouterProvider>
    </I18nProvider>
  );
}
