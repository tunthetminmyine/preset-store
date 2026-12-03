import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { formatMmk, unitPrice } from '../../shared/pricing';
import { SLIP_TYPES, validateCheckout } from '../../shared/validation';
import type { CheckoutField } from '../../shared/validation';
import { storeConfig } from '../config';
import { useCart } from '../lib/cart';
import { useI18n } from '../lib/i18n';
import { api, ApiRequestError } from '../lib/api';
import type { QuoteResponse } from '../lib/api';
import { savePreviewOrder } from '../lib/previewOrders';
import { useProducts } from '../lib/products';
import { CatalogueGate } from '../components/CatalogueGate';
import { Link, useRouter } from '../lib/router';

function CopyButton({ value }: { value: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="rounded-full border border-line px-3 py-1 text-xs text-mute hover:border-paper hover:text-paper"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? t('checkout.copied') : t('checkout.copy')}
    </button>
  );
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 text-sm text-danger">
      {children}
    </p>
  );
}

export function CheckoutPage() {
  const { t, l } = useI18n();
  const { ids, products, clear } = useCart();
  const { status } = useProducts();
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const { navigate } = useRouter();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [emailConfirm, setEmailConfirm] = useState('');
  const [txnRef, setTxnRef] = useState('');
  const [slip, setSlip] = useState<File | null>(null);
  const [slipUrl, setSlipUrl] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<CheckoutField, string>>>({});
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // The amount to pay is calculated by the server from database prices.
  const idsKey = ids.join(',');
  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    setQuote(null);
    setQuoteError(null);
    api
      .quote(idsKey.split(','))
      .then((q) => !cancelled && setQuote(q))
      .catch((e: unknown) => {
        if (cancelled) return;
        setQuoteError(e instanceof ApiRequestError && e.code === 'PRODUCT_UNAVAILABLE' ? 'checkout.quoteUnavailable' : 'common.loadError');
      });
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  // Preview of the chosen screenshot; free the memory when it changes.
  useEffect(() => {
    if (!slip) return setSlipUrl(null);
    const url = URL.createObjectURL(slip);
    setSlipUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [slip]);

  if (ids.length > 0 && status !== 'ready') {
    return (
      <section className="mx-auto max-w-6xl px-5 pt-14">
        <CatalogueGate>{null}</CatalogueGate>
      </section>
    );
  }

  if (products.length === 0) {
    return (
      <section className="mx-auto max-w-xl px-5 py-28 text-center">
        <p className="text-mute">{t('checkout.emptyCart')}</p>
        <Link to="/shop" className="btn btn-primary mt-6">
          {t('cart.browse')}
        </Link>
      </section>
    );
  }

  const totalMmk = quote?.totals.totalMmk;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (totalMmk === undefined) return;
    const result = validateCheckout({ name, email, emailConfirm, txnRef, slip: slip && { type: slip.type, size: slip.size }, agree });
    const messages: Partial<Record<CheckoutField, string>> = {};
    for (const [field, key] of Object.entries(result)) messages[field as CheckoutField] = t(`checkout.errors.${key}`);
    setErrors(messages);
    const first = Object.keys(messages)[0];
    if (first) {
      document.getElementById(`f-${first}`)?.focus();
      return;
    }
    setSubmitting(true);
    // PREVIEW: simulate the network request. Phase 4 sends the form + slip to the Worker.
    setTimeout(() => {
      const order = savePreviewOrder({
        email: email.trim().toLowerCase(),
        totalMmk,
        items: products.map((p) => ({ name: p.name, priceMmk: quote?.lines.find((x) => x.productId === p.id)?.unitPriceMmk ?? unitPrice(p) })),
      });
      clear();
      navigate(`/order/${order.id}`, { replace: true });
    }, 700);
  };

  const describe = (field: CheckoutField, hint?: string) => {
    const ids = [errors[field] ? `e-${field}` : '', hint ? `h-${field}` : ''].filter(Boolean).join(' ');
    return { 'aria-invalid': !!errors[field], 'aria-describedby': ids || undefined };
  };

  const [agreeBefore, agreeRest = ''] = t('checkout.agree').split('{terms}');
  const [agreeMiddle, agreeAfter = ''] = agreeRest.split('{refund}');

  return (
    <section className="mx-auto max-w-6xl px-5 pt-14">
      <h1 className="font-display text-4xl text-paper sm:text-5xl">{t('checkout.title')}</h1>

      <form onSubmit={onSubmit} noValidate className="mt-10 grid gap-10 lg:grid-cols-[1fr_360px]">
        <div className="space-y-10">
          {/* Step 1: pay */}
          <fieldset className="rounded-3xl border border-line p-6 sm:p-8">
            <legend className="px-2 text-lg font-medium text-paper">{t('checkout.payTitle')}</legend>
            <p className="text-sm text-mute">{t('checkout.payBody')}</p>
            <div className="mt-6 grid gap-6 sm:grid-cols-[1fr_180px]">
              <dl className="space-y-4 text-sm">
                <div>
                  <dt className="eyebrow">{t('checkout.amount')}</dt>
                  <dd className="mt-1 flex items-center gap-3">
                    {totalMmk !== undefined ? (
                      <>
                        <span className="font-display text-3xl text-amber tabular-nums">{formatMmk(totalMmk)}</span>
                        <CopyButton value={String(totalMmk)} />
                      </>
                    ) : quoteError ? (
                      <span className="text-sm text-danger">{t(quoteError)}</span>
                    ) : (
                      <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-amber" aria-label={t('common.loading')} />
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="eyebrow">{t('checkout.accountName')}</dt>
                  <dd className="mt-1 text-paper">{storeConfig.kbzpay.accountName}</dd>
                </div>
                <div>
                  <dt className="eyebrow">{t('checkout.phone')}</dt>
                  <dd className="mt-1 text-paper tabular-nums">{storeConfig.kbzpay.phone}</dd>
                </div>
              </dl>
              <div className="flex aspect-square w-full max-w-48 items-center justify-center justify-self-center rounded-2xl sm:max-w-none border border-dashed border-line bg-ink-2 p-4 text-center text-xs text-dim" aria-label={t('checkout.qr')}>
                {t('checkout.qrPlaceholder')}
              </div>
            </div>
          </fieldset>

          {/* Step 2: details */}
          <fieldset className="space-y-5 rounded-3xl border border-line p-6 sm:p-8">
            <legend className="px-2 text-lg font-medium text-paper">{t('checkout.detailsTitle')}</legend>

            <div>
              <label htmlFor="f-name" className="label">{t('checkout.name')}</label>
              <input id="f-name" className="field" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} {...describe('name')} />
              <FieldError id="e-name">{errors.name}</FieldError>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label htmlFor="f-email" className="label">{t('checkout.email')}</label>
                <input id="f-email" type="email" inputMode="email" autoComplete="email" className="field" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} {...describe('email', 'h')} />
                <FieldError id="e-email">{errors.email}</FieldError>
              </div>
              <div>
                <label htmlFor="f-emailConfirm" className="label">{t('checkout.emailConfirm')}</label>
                <input id="f-emailConfirm" type="email" inputMode="email" autoComplete="email" className="field" value={emailConfirm} onChange={(e) => setEmailConfirm(e.target.value)} onPaste={(e) => e.preventDefault()} maxLength={254} {...describe('emailConfirm')} />
                <FieldError id="e-emailConfirm">{errors.emailConfirm}</FieldError>
              </div>
              <p id="h-email" className="-mt-3 text-xs text-dim sm:col-span-2">{t('checkout.emailHint')}</p>
            </div>

            <div>
              <label htmlFor="f-txnRef" className="label">{t('checkout.txnRef')}</label>
              <input id="f-txnRef" className="field font-mono tracking-wide" inputMode="text" autoComplete="off" value={txnRef} onChange={(e) => setTxnRef(e.target.value.replace(/\s/g, ''))} maxLength={40} {...describe('txnRef', 'h')} />
              <p id="h-txnRef" className="mt-1.5 text-xs text-dim">{t('checkout.txnRefHint')}</p>
              <FieldError id="e-txnRef">{errors.txnRef}</FieldError>
            </div>

            <div>
              <span className="label">{t('checkout.slip')}</span>
              <div className="flex items-center gap-4">
                {slipUrl && <img src={slipUrl} alt="" className="h-24 w-16 rounded-lg border border-line object-cover" />}
                <div>
                  <button id="f-slip" type="button" className="btn btn-ghost" onClick={() => fileRef.current?.click()} {...describe('slip', 'h')}>
                    {slip ? t('checkout.slipChange') : t('checkout.slipChoose')}
                  </button>
                  {slip && <p className="mt-2 max-w-[16rem] truncate text-xs text-mute">{slip.name}</p>}
                </div>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept={SLIP_TYPES.join(',')}
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => setSlip(e.target.files?.[0] ?? null)}
              />
              <p id="h-slip" className="mt-1.5 text-xs text-dim">{t('checkout.slipHint')}</p>
              <FieldError id="e-slip">{errors.slip}</FieldError>
            </div>

            <div>
              <label className="flex items-start gap-3 text-sm text-paper/85">
                <input id="f-agree" type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1 h-4 w-4 accent-amber" {...describe('agree')} />
                <span>
                  {agreeBefore}
                  <Link to="/terms" target="_blank" className="underline underline-offset-2 hover:text-amber">{t('checkout.terms')}</Link>
                  {agreeMiddle}
                  <Link to="/refund" target="_blank" className="underline underline-offset-2 hover:text-amber">{t('checkout.refund')}</Link>
                  {agreeAfter}
                </span>
              </label>
              <FieldError id="e-agree">{errors.agree}</FieldError>
            </div>
          </fieldset>
        </div>

        {/* Summary */}
        <aside className="h-fit rounded-3xl border border-line bg-ink-2 p-6 lg:sticky lg:top-24">
          <h2 className="eyebrow">{t('checkout.summary')}</h2>
          <ul className="mt-4 space-y-3 text-sm">
            {products.map((p) => (
              <li key={p.id} className="flex justify-between gap-3">
                <span className="text-paper/85">{l(p.name)}</span>
                <span className="shrink-0 tabular-nums">{formatMmk(unitPrice(p))}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex justify-between border-t border-line pt-4 font-medium">
            <span>{t('cart.total')}</span>
            <span className="tabular-nums">{totalMmk !== undefined ? formatMmk(totalMmk) : '…'}</span>
          </div>
          <button type="submit" className="btn btn-primary mt-6 w-full" disabled={submitting || totalMmk === undefined}>
            {submitting ? t('checkout.submitting') : t('checkout.submit')}
          </button>
          <p className="mt-4 rounded-xl bg-amber/10 p-3 text-xs text-amber">{t('checkout.previewNote')}</p>
        </aside>
      </form>
    </section>
  );
}
