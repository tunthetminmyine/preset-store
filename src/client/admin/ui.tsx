// Small building blocks for the dashboard.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { PayStatus } from './api';

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(() => {
    const n = ++seq.current;
    setLoading(true);
    load()
      .then((d) => {
        if (n === seq.current) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: unknown) => n === seq.current && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => n === seq.current && setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(reload, [reload]);
  return { data, error, loading, reload };
}

/** Run an action with a busy flag and an error/notice message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (success) setNotice(success);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, notice, run, setError, setNotice };
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line bg-ink-2 p-5 ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' | 'ok'; small?: boolean };
export function Btn({ variant = 'ghost', small, className = '', ...rest }: BtnProps) {
  const v = {
    primary: 'bg-paper text-ink hover:bg-amber',
    ghost: 'border border-line text-paper hover:border-paper',
    danger: 'border border-danger/60 text-danger hover:bg-danger hover:text-ink',
    ok: 'bg-ok text-ink hover:brightness-110',
  }[variant];
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 rounded-full font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${small ? 'px-3 py-1.5 text-xs' : 'px-5 py-2.5 text-sm'} ${v} ${className}`}
      {...rest}
    />
  );
}

export function Msg({ error, notice }: { error?: string | null; notice?: string | null }) {
  if (error) return <p className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">{error}</p>;
  if (notice) return <p className="rounded-xl border border-ok/40 bg-ok/10 px-4 py-3 text-sm text-ok" role="status">{notice}</p>;
  return null;
}

export function Loading() {
  return <p className="py-10 text-center text-sm text-mute">Loading…</p>;
}

const statusStyle: Record<string, string> = {
  pending_verification: 'bg-amber/15 text-amber',
  approved: 'bg-ok/15 text-ok',
  rejected: 'bg-danger/15 text-danger',
  active: 'bg-ok/15 text-ok',
  draft: 'bg-ink-3 text-mute',
  archived: 'bg-ink-3 text-dim',
  sent: 'bg-ok/15 text-ok',
  pending: 'bg-amber/15 text-amber',
  claimed: 'bg-teal/15 text-teal',
  failed: 'bg-danger/15 text-danger',
};
const statusLabel: Record<string, string> = { pending_verification: 'Pending' };

export function Badge({ status, children }: { status: PayStatus | string; children?: ReactNode }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyle[status] ?? 'bg-ink-3 text-mute'}`}>
      {children ?? statusLabel[status] ?? status.replace(/_/g, ' ')}
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-mute">{hint}</span>}
    </label>
  );
}

export const input = 'w-full rounded-xl border border-line bg-ink px-3 py-2.5 text-sm text-paper placeholder:text-dim outline-none focus:border-amber';
