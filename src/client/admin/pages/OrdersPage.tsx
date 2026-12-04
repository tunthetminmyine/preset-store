import { useState } from 'react';
import { Link, useRouter } from '../../lib/router';
import { admin, mmk, when } from '../api';
import { Badge, Btn, Card, Loading, Msg, input, useLoad } from '../ui';

const FILTERS = [
  { v: '', label: 'All' },
  { v: 'pending_verification', label: 'Pending' },
  { v: 'approved', label: 'Approved' },
  { v: 'rejected', label: 'Rejected' },
];

export function OrdersPage() {
  const { search, navigate } = useRouter();
  const params = new URLSearchParams(search);
  const status = params.get('status') ?? '';
  const q = params.get('q') ?? '';
  const offset = Number(params.get('offset') ?? 0) || 0;
  const [text, setText] = useState(q);
  const list = useLoad(() => admin.orders({ status, q, offset }), [status, q, offset]);

  const go = (next: Record<string, string | number>) => {
    const p = new URLSearchParams({ status, q, offset: '0', ...Object.fromEntries(Object.entries(next).map(([k, v]) => [k, String(v)])) });
    for (const [k, v] of [...p.entries()]) if (!v || v === '0') p.delete(k);
    navigate(`/admin/orders${p.size ? `?${p}` : ''}`);
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold">Orders</h1>
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Btn key={f.v} small variant={status === f.v ? 'primary' : 'ghost'} onClick={() => go({ status: f.v })}>
            {f.label}
          </Btn>
        ))}
        <form
          className="ml-auto flex w-full gap-2 sm:w-auto"
          onSubmit={(e) => {
            e.preventDefault();
            go({ q: text.trim() });
          }}
        >
          <input className={`${input} sm:w-72`} placeholder="Order no, email, name or KBZPay ref" value={text} onChange={(e) => setText(e.target.value)} />
          <Btn type="submit" small>Search</Btn>
        </form>
      </div>
      <Card>
        {list.error && <Msg error={list.error} />}
        {!list.data ? (
          <Loading />
        ) : list.data.orders.length === 0 ? (
          <p className="py-6 text-center text-sm text-mute">No orders found.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs uppercase tracking-wider text-mute">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Order</th>
                    <th className="py-2 pr-3 font-medium">Customer</th>
                    <th className="py-2 pr-3 font-medium">Products</th>
                    <th className="py-2 pr-3 text-right font-medium">Total</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.data.orders.map((o) => (
                    <tr key={o.id} className="cursor-pointer hover:bg-ink-3" onClick={() => navigate(`/admin/orders/${o.id}`)}>
                      <td className="py-3 pr-3">
                        <Link to={`/admin/orders/${o.id}`} className="font-medium hover:text-amber">{o.publicNo}</Link>
                        {o.isSample && <span className="ml-2 text-xs text-dim">test</span>}
                      </td>
                      <td className="py-3 pr-3">
                        {o.customerName}
                        <span className="block text-xs text-dim">{o.customerEmail}</span>
                      </td>
                      <td className="max-w-[16rem] truncate py-3 pr-3 text-mute" title={o.items}>{o.items}</td>
                      <td className="py-3 pr-3 text-right whitespace-nowrap">{mmk(o.totalMmk)}</td>
                      <td className="py-3 pr-3"><Badge status={o.paymentStatus} /></td>
                      <td className="py-3 whitespace-nowrap text-mute">{when(o.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex items-center justify-between text-sm text-mute">
              <span>
                {offset + 1}–{offset + list.data.orders.length} of {list.data.total}
              </span>
              <span className="flex gap-2">
                <Btn small disabled={offset === 0} onClick={() => go({ offset: Math.max(0, offset - 50) })}>← Newer</Btn>
                <Btn small disabled={offset + 50 >= list.data.total} onClick={() => go({ offset: offset + 50 })}>Older →</Btn>
              </span>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
