import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { formatMmk } from '../../shared/pricing';
import { SLIP_TYPES, validateCheckout } from '../../shared/validation';
import type { CheckoutField } from '../../shared/validation';
import { CatalogueGate } from '../components/CatalogueGate';
import { Turnstile } from '../components/Turnstile';
import type { TurnstileHandle } from '../components/Turnstile';
import { api, ApiRequestError } from '../lib/api';
import type { PublicSettings, QuoteResponse } from '../lib/api';
import { useCart } from '../lib/cart';
import { useI18n } from '../lib/i18n';
import { useProducts } from '../lib/products';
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

/** Server error codes we explain to the customer; anything else gets a generic message. */
const KNOWN_ERRORS = ['TXN_REF_USED', 'TURNSTILE_FAILED', 'RATE_LIMITED', 'SLIP_INVALID', 'SLIP_TOO_LARGE', 'PRODUCT_UNAVAILABLE', 'STORAGE_FULL', 'NETWORK'];

export function CheckoutPage() {
  const { t, l, lang } = useI18n();
  const { ids, products, clear } = useCart();
  const { status } = useProducts();
  const { navigate } = useRouter();

  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [settings, setSettings] = useState<PublicSettings | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [emailConfirm, setEmailConfirm] = useState('');
  const [txnRef, setTxnRef] = useState('');
  const [slip, setSlip] = useState<File | null>(null);
  const [slipUrl, setSlipUrl] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<CheckoutField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [botCheckError, setBotCheckError] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const turnstileRef = useRef<TurnstileHandle>(null);

  // KBZPay details + Turnstile key come from the server.
  useEffect(() => {
    api.settings().then(setSettings).catch(() => setFormError('common.loadError'));
  }, []);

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
  const unitPrices = new Map(quote?.lines.map((x) => [x.productId, x.unitPriceMmk]));

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (totalMmk === undefined || submitting) return;
    setFormError(null);
    const result = validateCheckout({ name, email, emailConfirm, txnRef, slip: slip && { type: slip.type, size: slip.size }, agree });
    const messages: Partial<Record<CheckoutField, string>> = {};
    for (const [field, key] of Object.entries(result)) messages[field as CheckoutField] = t(`checkout.errors.${key}`);
    setErrors(messages);
    const first = Object.keys(messages)[0];
    if (first) {
      document.getElementById(`f-${first}`)?.focus();
      return;
    }
    if (!token) {
      setFormError('checkout.errors.server.TURNSTILE_WAIT');
      return;
    }

    const form = new FormData();
    for (const id of ids) form.append('productIds', id);
    form.append('name', name.trim());
    form.append('email', email.trim());
    form.append('emailConfirm', emailConfirm.trim());
    form.append('txnRef', txnRef.trim());
    form.append('lang', lang);
    form.append('agree', String(agree));
    form.append('cf-turnstile-response', token);
    form.append('slip', slip!);

    setSubmitting(true);
    try {
      const order = await api.createOrder(form);
      clear();
      navigate(`/order/${order.id}`, { replace: true });
    } catch (err) {
      const code = err instanceof ApiRequestError ? err.code : 'NETWORK';
      if (code === 'VALIDATION' && err instanceof ApiRequestError && err.fields) {
        const fieldMessages: Partial<Record<CheckoutField, string>> = {};
        for (const [field, key] of Object.entries(err.fields)) fieldMessages[field as CheckoutField] = t(`checkout.errors.${key}`);
        setErrors(fieldMessages);
      } else if (code === 'TXN_REF_USED') {
        setErrors({ txnRef: t('checkout.errors.server.TXN_REF_USED') });
        document.getElementById('f-txnRef')?.focus();
      } else if (code === 'SLIP_INVALID' || code === 'SLIP_TOO_LARGE') {
        setErrors({ slip: t(`checkout.errors.server.${code}`) });
      } else {
        setFormError(`checkout.errors.server.${KNOWN_ERRORS.includes(code) ? code : 'GENERIC'}`);
      }
      // A Turnstile token works only once: get a fresh one for the next try.
      turnstileRef.current?.reset();
    } finally {
      setSubmitting(false);
    }
  };

  const describe = (field: CheckoutField, hint?: string) => {
    const idsFor = [errors[field] ? `e-${field}` : '', hint ? `h-${field}` : ''].filter(Boolean).join(' ');
    return { 'aria-invalid': !!errors[field], 'aria-describedby': idsFor || undefined };
  };

  const [agreeBefore, agreeRest = ''] = t('checkout.agree').split('{terms}');
  const [agreeMiddle, agreeAfter = ''] = agreeRest.split('{refund}');
  const kbz = settings?.kbzpay;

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
                  <dd className="mt-1 text-paper">{kbz?.accountName || t('checkout.notSetYet')}</dd>
                </div>
                {/* The number is optional: many people pay by scanning the QR code. */}
                {kbz?.phone && (
                  <div>
                    <dt className="eyebrow">{t('checkout.phone')}</dt>
                    <dd className="mt-1 flex items-center gap-3 text-paper tabular-nums">
                      {kbz.phone}
                      <CopyButton value={kbz.phone.replace(/\s/g, '')} />
                    </dd>
                  </div>
                )}
              </dl>
              {kbz?.hasQr ? (
                <div className="w-full max-w-48 justify-self-center sm:max-w-none">
                  {/* Tap to open full size; "Save" lets phone users scan it from their gallery inside KBZPay. */}
                  <a href="/api/kbzpay-qr" target="_blank" rel="noopener" className="block overflow-hidden rounded-2xl border border-line bg-white" title={t('checkout.qrOpen')}>
                    <img src="/api/kbzpay-qr" alt={t('checkout.qr')} className="block h-auto w-full" />
                  </a>
                  <div className="mt-2 flex justify-center gap-3 text-xs">
                    <a href="/api/kbzpay-qr" target="_blank" rel="noopener" className="text-mute underline underline-offset-2 hover:text-paper">{t('checkout.qrOpen')}</a>
                    <a href="/api/kbzpay-qr" download="kbzpay-qr.jpg" className="text-mute underline underline-offset-2 hover:text-paper">{t('checkout.qrSave')}</a>
                  </div>
                </div>
              ) : (
                <div className="flex aspect-square w-full max-w-48 items-center justify-center justify-self-center rounded-2xl border border-dashed border-line bg-ink-2 p-4 text-center text-xs text-dim sm:max-w-none">
                  {t('checkout.qrPlaceholder')}
                </div>
              )}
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
                <span className="shrink-0 tabular-nums">{unitPrices.has(p.id) ? formatMmk(unitPrices.get(p.id)!) : '…'}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex justify-between border-t border-line pt-4 font-medium">
            <span>{t('cart.total')}</span>
            <span className="tabular-nums">{totalMmk !== undefined ? formatMmk(totalMmk) : '…'}</span>
          </div>

          <div className="mt-6">
            {settings ? (
              <Turnstile ref={turnstileRef} siteKey={settings.turnstileSiteKey} onToken={setToken} onError={() => setBotCheckError(true)} />
            ) : (
              <div className="min-h-[65px]" />
            )}
            {botCheckError && <p className="mt-2 text-xs text-danger">{t('checkout.errors.server.TURNSTILE_LOAD')}</p>}
          </div>

          <button type="submit" className="btn btn-primary mt-4 w-full" disabled={submitting || totalMmk === undefined}>
            {submitting ? t('checkout.submitting') : t('checkout.submit')}
          </button>
          {formError && (
            <p role="alert" className="mt-4 rounded-xl bg-danger/10 p-3 text-sm text-danger">
              {t(formError)}
            </p>
          )}
          <p className="mt-4 text-xs text-dim">{t('checkout.afterSubmit')}</p>
        </aside>
      </form>
    </section>
  );
}
