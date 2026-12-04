import { useState } from 'react';
import { Link } from '../../lib/router';
import { useMe } from '../me';
import { admin, mmk, PARTNER_LABEL, REJECT_REASONS, when } from '../api';
import { Badge, Btn, Card, Loading, Msg, input, useAction, useLoad } from '../ui';

const ACTION_LABEL: Record<string, string> = {
  'order.created': 'Order placed',
  'payment.approved': 'Payment approved',
  'payment.rejected': 'Payment rejected',
  'email.sent': 'Email sent',
  'order.links_resent': 'Download link resent',
  'order.email_changed': 'Email address changed',
};

export function OrderDetailPage({ id }: { id: string }) {
  const me = useMe();
  const d = useLoad(() => admin.order(id), [id]);
  const act = useAction();
  const [rejecting, setRejecting] = useState(false);
  const [editEmail, setEditEmail] = useState<string | null>(null);
  const [slipOpen, setSlipOpen] = useState(false);

  if (!d.data) return d.error ? <Msg error={d.error} /> : <Loading />;
  const { order, items, emails, links, downloads, history } = d.data;
  const canDecide = me.role !== 'viewer' && order.paymentStatus === 'pending_verification';
  const canChange = me.role !== 'viewer';
  const done = (msg: string) => () => {
    act.setNotice(msg);
    d.reload();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/admin/orders" className="text-sm text-mute hover:text-paper">← Orders</Link>
        <h1 className="text-2xl font-semibold">{order.publicNo}</h1>
        <Badge status={order.paymentStatus} />
        {order.isSample && <span className="text-xs text-dim">test order</span>}
      </div>
      <Msg error={act.error} notice={act.notice} />

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          <Card title="Payment check · ငွေစစ်ရန်">
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="text-mute">Must receive</dt>
              <dd className="text-lg font-semibold text-amber">{mmk(order.totalMmk)}</dd>
              <dt className="text-mute">KBZPay ref</dt>
              <dd className="font-mono">{order.payment.txnRef}</dd>
              <dt className="text-mute">Placed</dt>
              <dd>{when(order.createdAt)}</dd>
              {order.payment.decidedAt && (
                <>
                  <dt className="text-mute">Decided</dt>
                  <dd>
                    {when(order.payment.decidedAt)} by {order.payment.decidedBy ?? '—'}
                    {order.payment.rejectedReason && <span className="block text-danger">{REJECT_REASONS[order.payment.rejectedReason] ?? order.payment.rejectedReason}</span>}
                  </dd>
                </>
              )}
            </dl>
            {order.payment.hasSlip ? (
              <div className="mt-4">
                <button type="button" onClick={() => setSlipOpen(!slipOpen)} className="block w-full overflow-hidden rounded-xl border border-line bg-ink">
                  <img src={admin.slipUrl(order.id)} alt="Payment screenshot" className={`mx-auto ${slipOpen ? 'max-h-none' : 'max-h-80'} object-contain`} />
                </button>
                <p className="mt-1 text-xs text-dim">Tap the screenshot to {slipOpen ? 'shrink' : 'enlarge'}. Compare amount, ref and time with your KBZPay app.</p>
              </div>
            ) : (
              <p className="mt-4 text-sm text-dim">No screenshot (test order, or deleted after the retention period).</p>
            )}

            {canDecide && !rejecting && (
              <div className="mt-5 flex flex-wrap gap-2">
                <Btn variant="ok" disabled={act.busy} onClick={() => act.run(() => admin.approve(order.id)).then((ok) => ok && done('Approved — the download email is on its way.')())}>
                  ✅ Approve
                </Btn>
                <Btn variant="danger" disabled={act.busy} onClick={() => setRejecting(true)}>
                  ❌ Reject…
                </Btn>
              </div>
            )}
            {canDecide && rejecting && (
              <div className="mt-5 space-y-2">
                <p className="text-sm text-mute">Why? The customer gets an email with this reason.</p>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(REJECT_REASONS).map(([k, label]) => (
                    <Btn key={k} small variant="danger" disabled={act.busy} onClick={() => act.run(() => admin.reject(order.id, k)).then((ok) => ok && (setRejecting(false), done('Rejected — the customer will be emailed.')()))}>
                      {label}
                    </Btn>
                  ))}
                  <Btn small onClick={() => setRejecting(false)}>Cancel</Btn>
                </div>
              </div>
            )}
          </Card>

          <Card title="Products">
            <ul className="divide-y divide-line text-sm">
              {items.map((i) => (
                <li key={i.id} className="flex justify-between gap-3 py-2">
                  <span>
                    {i.name} <span className="text-xs text-dim">· {PARTNER_LABEL[i.ownerPartnerId] ?? i.ownerPartnerId}</span>
                  </span>
                  <span className="whitespace-nowrap">
                    {i.unitPriceMmk < i.listPriceMmk && <s className="mr-2 text-dim">{mmk(i.listPriceMmk)}</s>}
                    {mmk(i.netMmk)}
                  </span>
                </li>
              ))}
              {order.discountMmk > 0 && (
                <li className="flex justify-between py-2 text-mute">
                  <span>Discount</span>
                  <span>−{mmk(order.discountMmk)}</span>
                </li>
              )}
              <li className="flex justify-between py-2 font-semibold">
                <span>Total</span>
                <span>{mmk(order.totalMmk)}</span>
              </li>
            </ul>
          </Card>

          <Card title="History">
            <ol className="space-y-2 text-sm">
              {history.map((h, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2">
                  <span>
                    {ACTION_LABEL[h.action] ?? h.action}
                    <span className="text-xs text-dim"> · {h.actor.replace(/^admin:/, '')}</span>
                  </span>
                  <span className="text-mute">{when(h.at)}</span>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-5">
          <Card title="Customer">
            <p className="font-medium">{order.customerName}</p>
            {editEmail === null ? (
              <p className="break-all text-sm text-mute">
                {order.customerEmail}
                {canChange && (
                  <button type="button" className="ml-2 text-xs text-amber hover:underline" onClick={() => setEditEmail(order.customerEmail)}>
                    fix
                  </button>
                )}
              </p>
            ) : (
              <form
                className="mt-2 space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  act.run(() => admin.changeEmail(order.id, editEmail)).then((ok) => ok && (setEditEmail(null), done('Email updated. Use “Resend link” to send to the new address.')()));
                }}
              >
                <input className={input} type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} required />
                <div className="flex gap-2">
                  <Btn small type="submit" variant="primary" disabled={act.busy}>Save</Btn>
                  <Btn small onClick={() => setEditEmail(null)}>Cancel</Btn>
                </div>
              </form>
            )}
            <p className="mt-1 text-xs text-dim">Language: {order.lang === 'my' ? 'Burmese' : 'English'}</p>
          </Card>

          <Card title="Downloads">
            {order.paymentStatus !== 'approved' ? (
              <p className="text-sm text-mute">Links are sent after approval.</p>
            ) : (
              <>
                {links.length === 0 && <p className="text-sm text-mute">Link is created when the email is sent (within ~1 minute).</p>}
                <ul className="space-y-1 text-sm">
                  {links.map((l) => (
                    <li key={l.id} className={l.revokedAt ? 'text-dim line-through' : ''}>
                      Link {when(l.createdAt)} → expires {when(l.expiresAt)} · {l.downloads} downloads
                    </li>
                  ))}
                </ul>
                {downloads.length > 0 && (
                  <ul className="mt-3 space-y-1 text-xs text-mute">
                    {downloads.map((f) => (
                      <li key={f.fileName}>
                        {f.fileName}: {f.count}×
                      </li>
                    ))}
                  </ul>
                )}
                {canChange && (
                  <Btn small className="mt-4" disabled={act.busy} onClick={() => act.run(() => admin.resend(order.id)).then((ok) => ok && done('A new link will be emailed within a minute. The old link stops working.')())}>
                    ↻ Resend link
                  </Btn>
                )}
              </>
            )}
          </Card>

          <Card title="Emails">
            <ul className="space-y-2 text-sm">
              {emails.map((e) => (
                <li key={e.id}>
                  <div className="flex items-center justify-between gap-2">
                    <span>{e.kind.replace(/_/g, ' ')}</span>
                    <Badge status={e.status} />
                  </div>
                  <span className="block text-xs text-dim">
                    {e.to} · {when(e.sentAt ?? e.createdAt)}
                    {e.lastError && <span className="block text-danger">{e.lastError}</span>}
                  </span>
                  {e.status === 'failed' && canChange && (
                    <Btn small className="mt-1" disabled={act.busy} onClick={() => act.run(() => admin.retryEmail(e.id)).then((ok) => ok && done('Email queued again.')())}>
                      Retry
                    </Btn>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
