import { useState } from 'react';
import { formatMmk } from '../../shared/pricing';
import { storeConfig } from '../config';
import { useI18n } from '../lib/i18n';
import { getPreviewOrder } from '../lib/previewOrders';
import { NotFoundPage } from './NotFoundPage';

type DemoState = 'pending' | 'approved' | 'emailed' | 'rejected';
const stepIndex: Record<DemoState, number> = { pending: 1, approved: 2, emailed: 3, rejected: 1 };

export function OrderPage({ id }: { id: string }) {
  const { t, tr, l } = useI18n();
  const order = getPreviewOrder(id);
  const [state, setState] = useState<DemoState>('pending');

  if (!order) return <NotFoundPage message={t('order.notFound')} />;

  const steps = tr<{ title: string; body: string }[]>('order.steps');
  const current = stepIndex[state];
  const rejected = state === 'rejected';
  const [helpBefore, helpAfter = ''] = t('order.help').split('{email}');

  return (
    <section className="mx-auto max-w-3xl px-5 pt-14">
      <p className="eyebrow">{t('order.thanks')}</p>
      <h1 className="font-display mt-3 text-4xl text-paper sm:text-5xl">{t('order.title', { no: order.publicNo })}</h1>

      <div className="mt-10 rounded-3xl border border-line p-6 sm:p-8">
        <h2 className="text-lg font-medium text-paper">{t('order.statusTitle')}</h2>
        <ol className="mt-6 space-y-0">
          {steps.map((s, i) => {
            const done = i < current || (i === current && state === 'emailed');
            const active = i === current && !done;
            const failed = rejected && i === current;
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
          <dd className="mt-2 break-all text-paper">{order.email}</dd>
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
                <li key={it.name.en} className="flex justify-between gap-3 text-paper/85">
                  <span>{l(it.name)}</span>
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

      {/* Preview-only control so the partners can review every status screen. Removed in Phase 4. */}
      <div className="mt-10 rounded-2xl border border-dashed border-amber/40 p-4">
        <p className="text-xs text-amber">{t('order.demo')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {(Object.keys(stepIndex) as DemoState[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setState(s)}
              aria-pressed={state === s}
              className={`rounded-full px-3 py-1 text-xs ${state === s ? 'bg-amber text-ink' : 'border border-line text-mute hover:text-paper'}`}
            >
              {t(`order.demoStates.${s}`)}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
