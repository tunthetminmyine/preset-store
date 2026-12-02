import { useI18n } from '../lib/i18n';
import { Link } from '../lib/router';

export function NotFoundPage({ message }: { message?: string }) {
  const { t } = useI18n();
  return (
    <section className="mx-auto max-w-xl px-5 py-32 text-center">
      <p className="font-display text-7xl text-amber">404</p>
      <h1 className="mt-4 text-2xl font-medium text-paper">{t('notFound.title')}</h1>
      <p className="mt-3 text-mute">{message ?? t('notFound.body')}</p>
      <Link to="/shop" className="btn btn-primary mt-8">
        {t('common.backToShop')}
      </Link>
    </section>
  );
}
