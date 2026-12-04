import { Link } from '../../lib/router';
import { admin, bytes, mmk, when } from '../api';
import { Btn, Card, Loading, Msg, useAction, useLoad } from '../ui';

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'amber' | 'danger' }) {
  return (
    <div className="rounded-2xl border border-line bg-ink-2 p-5">
      <p className="text-xs uppercase tracking-wider text-mute">{label}</p>
      <p className={`mt-2 text-2xl font-semibold ${tone === 'amber' ? 'text-amber' : tone === 'danger' ? 'text-danger' : ''}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-mute">{sub}</p>}
    </div>
  );
}

export function HomePage() {
  const stats = useLoad(() => admin.stats(), []);
  const pending = useLoad(() => admin.orders({ status: 'pending_verification' }), []);
  const failed = useLoad(() => admin.failedEmails(), []);
  const act = useAction();

  if (!stats.data) return stats.error ? <Msg error={stats.error} /> : <Loading />;
  const s = stats.data;
  const pct = Math.round((s.storage.usedBytes / s.storage.limitBytes) * 100);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Home</h1>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Waiting for check" value={String(s.pendingOrders)} sub="slips to verify · စစ်ရန်" tone={s.pendingOrders ? 'amber' : undefined} />
        <Stat label="Today" value={mmk(s.today.salesMmk)} sub={`${s.today.orders} approved order${s.today.orders === 1 ? '' : 's'}`} />
        <Stat label="This month" value={mmk(s.month.salesMmk)} sub={`${s.month.orders} approved order${s.month.orders === 1 ? '' : 's'}`} />
        <Stat label="Storage" value={`${pct}%`} sub={`${bytes(s.storage.usedBytes)} of ${bytes(s.storage.limitBytes)}`} tone={pct > 80 ? 'danger' : undefined} />
      </div>

      <Card title="Waiting for payment check" actions={<Link to="/admin/orders?status=pending_verification" className="text-sm text-mute hover:text-paper">All orders →</Link>}>
        {!pending.data ? (
          <Loading />
        ) : pending.data.orders.length === 0 ? (
          <p className="text-sm text-mute">Nothing waiting. 🎉</p>
        ) : (
          <ul className="divide-y divide-line">
            {pending.data.orders.slice(0, 10).map((o) => (
              <li key={o.id}>
                <Link to={`/admin/orders/${o.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:text-amber">
                  <span>
                    <span className="font-medium">{o.publicNo}</span> <span className="text-mute">· {o.customerName}</span>
                    <span className="block text-xs text-dim">{o.items}</span>
                  </span>
                  <span className="text-right text-sm">
                    {mmk(o.totalMmk)}
                    <span className="block text-xs text-dim">{when(o.createdAt)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {failed.data && failed.data.emails.length > 0 && (
        <Card title={<span className="text-danger">Emails that failed ({failed.data.emails.length})</span>}>
          <Msg error={act.error} notice={act.notice} />
          <ul className="divide-y divide-line">
            {failed.data.emails.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span>
                  {e.publicNo && e.orderId ? <Link to={`/admin/orders/${e.orderId}`} className="font-medium hover:text-amber">{e.publicNo}</Link> : '—'} · {e.kind.replace(/_/g, ' ')} → {e.to}
                  <span className="block text-xs text-dim">{e.lastError}</span>
                </span>
                <Btn small disabled={act.busy} onClick={() => act.run(() => admin.retryEmail(e.id), 'Queued again.').then(() => failed.reload())}>
                  Retry
                </Btn>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
