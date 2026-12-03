import { useEffect, useState } from 'react';
import { formatMmk } from '../../shared/pricing';
import { storeConfig } from '../config';
import { api, ApiRequestError } from '../lib/api';
import type { PublicOrder } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useProducts } from '../lib/products';
import { NotFoundPage } from './NotFoundPage';

/** Which of the 4 steps we're on: 0 received, 1 checking, 2 approved, 3 emailed. */
function currentStep(o: PublicOrder): number {
  if (o.paymentStatus !== 'approved') return 1;
  return o.fulfillmentStatus === 'email_sent' ? 3 : 2;
}

export function OrderPage({ id }: { id: string }) {
  const { t, tr, l } = useI18n();
  const { byId } = useProducts();
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');

  // Load now, then check again every 30 s while the payment is being checked.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const { order: o } = await api.order(id);
        if (cancelled) return;
        setOrder(o);
        setState('ready');
        if (o.paymentStatus === 'pending_verification' || o.fulfillmentStatus !== 'email_sent') timer = setTimeout(load, 30_000);
      } catch (err) {
        if (cancelled) return;
        setState(err instanceof ApiRequestError && err.status === 404 ? 'missing' : 'error');
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id]);

  if (state === 'missing') return <NotFoundPage message={t('order.notFound')} />;
  if (state === 'error') {
    return (
      <section className="mx-auto max-w-md px-5 py-28 text-center">
        <p className="text-mute">{t('common.loadError')}</p>
        <button type="button" className="btn btn-ghost mt-6" onClick={() => window.location.reload()}>
          {t('common.retry')}
        </button>
      </section>
    );
  }
  if (!order) {
    return (
      <div className="flex justify-center py-28" role="status">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-amber" aria-hidden="true" />
        <span className="sr-only">{t('common.loading')}</span>
      </div>
    );
  }

  const steps = tr<{ title: string; body: string }[]>('order.steps');
  const current = currentStep(order);
  const rejected = order.paymentStatus === 'rejected';
  const [helpBefore, helpAfter = ''] = t('order.help').split('{email}');

  return (
    <section className="mx-auto max-w-3xl px-5 pt-14">
      <p className="eyebrow">{t('order.thanks')}</p>
      <h1 className="font-display mt-3 text-4xl text-paper sm:text-5xl">{t('order.title', { no: order.publicNo })}</h1>

      <div className="mt-10 rounded-3xl border border-line p-6 sm:p-8">
        <h2 className="text-lg font-medium text-paper">{t('order.statusTitle')}</h2>
        <ol className="mt-6 space-y-0">
          {steps.map((s, i) => {
            const done = i < current || (i === current && current === 3);
            const active = i === current && !done;
            const failed = rejected && i === 1;
            return (
              <li key={s.title} className="relative flex gap-4 pb-7 last:pb-0">
                {i < steps.length - 1 && (
                  <span className={`absolute top-7 left-[13px] h-[calc(100%-1.75rem)] w-px ${i < current ? 'bg-ok/60' : 'bg-line'}`} aria-hidden="true" />
                )}
                <span
                  className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs ${
                    failed ? 'border-danger bg-danger/15 text-danger' : done ? 'border-ok bg-ok/15 text-ok' : active ? 'border-amber bg-amber/15 text-amber' : 'border-line text-dim'
                  }`}
                >
                  {failed ? '!' : done ? '✓' : i + 1}
                  {active && !failed && <span className="absolute inset-0 animate-ping rounded-full border border-amber/60" aria-hidden="true" />}
                </span>
                <div className={i > current ? 'opacity-50' : ''}>
                  <p className={`font-medium ${failed ? 'text-danger' : 'text-paper'}`}>{s.title}</p>
                  <p className="mt-0.5 text-sm text-mute">{failed ? t('order.rejected') : s.body}</p>
                </div>
              </li>
            );
          })}
        </ol>
        <p className="mt-7 rounded-xl bg-ink-2 p-4 text-sm text-mute">{t('order.keepPage')}</p>
      </div>

      <dl className="mt-6 grid gap-px overflow-hidden rounded-3xl border border-line bg-line text-sm sm:grid-cols-2">
        <div className="bg-ink p-6">
          <dt className="eyebrow">{t('order.email')}</dt>
          <dd className="mt-2 break-all text-paper">{order.emailMasked}</dd>
        </div>
        <div className="bg-ink p-6">
          <dt className="eyebrow">{t('order.total')}</dt>
          <dd className="mt-2 text-paper tabular-nums">{formatMmk(order.totalMmk)}</dd>
        </div>
        <div className="bg-ink p-6 sm:col-span-2">
          <dt className="eyebrow">{t('order.items')}</dt>
          <dd className="mt-2">
            <ul className="space-y-1.5">
              {order.items.map((it) => (
                <li key={it.productId} className="flex justify-between gap-3 text-paper/85">
                  <span>{byId(it.productId) ? l(byId(it.productId)!.name) : it.name}</span>
                  <span className="tabular-nums">{formatMmk(it.priceMmk)}</span>
                </li>
              ))}
            </ul>
          </dd>
        </div>
      </dl>

      <p className="mt-6 text-sm text-mute">
        {helpBefore}
        <a href={`mailto:${storeConfig.supportEmail}?subject=${encodeURIComponent(order.publicNo)}`} className="text-paper underline underline-offset-2 hover:text-amber">
          {storeConfig.supportEmail}
        </a>
        {helpAfter}
      </p>
    </section>
  );
}
