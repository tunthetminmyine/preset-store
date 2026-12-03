import type { ReactNode } from 'react';
import { useI18n } from '../lib/i18n';
import { useProducts } from '../lib/products';

/** Shows a loading or error message until the product catalogue is available. */
export function CatalogueGate({ children }: { children: ReactNode }) {
  const { status, retry } = useProducts();
  const { t } = useI18n();
  if (status === 'ready') return <>{children}</>;
  if (status === 'loading') {
    return (
      <div className="flex justify-center py-24" role="status" aria-live="polite">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-amber" aria-hidden="true" />
        <span className="sr-only">{t('common.loading')}</span>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-md py-24 text-center" role="alert">
      <p className="text-mute">{t('common.loadError')}</p>
      <button type="button" className="btn btn-ghost mt-6" onClick={retry}>
        {t('common.retry')}
      </button>
    </div>
  );
}
