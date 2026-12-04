import { useState } from 'react';
import { useMe } from '../me';
import { admin, mmk, PARTNER_LABEL, yangonToday } from '../api';
import { Btn, Card, Field, Loading, Msg, input, useAction, useLoad } from '../ui';

function monthStart(d: string) {
  return `${d.slice(0, 8)}01`;
}
function prevMonth(d: string): [string, string] {
  const first = new Date(`${monthStart(d)}T00:00:00Z`);
  const end = new Date(first.getTime() - 86400000);
  const start = `${end.toISOString().slice(0, 8)}01`;
  return [start, end.toISOString().slice(0, 10)];
}

export function ReportsPage() {
  const me = useMe();
  const today = yangonToday();
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [samples, setSamples] = useState(false);
  const r = useLoad(() => admin.report(from, to, samples), [from, to, samples]);
  const act = useAction();
  const [exp, setExp] = useState({ spentOn: today, description: '', amountMmk: '', paidByPartnerId: 'partner_resolve', split: 'equal' as 'equal' | 'payer_only' });

  const presets: [string, [string, string]][] = [
    ['This month', [monthStart(today), today]],
    ['Last month', prevMonth(today)],
    ['This year', [`${today.slice(0, 4)}-01-01`, today]],
  ];

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold">Reports</h1>
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          {presets.map(([label, [f, t]]) => (
            <Btn key={label} small variant={from === f && to === t ? 'primary' : 'ghost'} onClick={() => (setFrom(f), setTo(t))}>
              {label}
            </Btn>
          ))}
          <Field label="From">
            <input className={input} type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <input className={input} type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 pb-3 text-sm text-mute">
            <input type="checkbox" checked={samples} onChange={(e) => setSamples(e.target.checked)} /> include test orders
          </label>
          <a className="btn btn-ghost ml-auto" href={admin.csvUrl(from, to, samples)}>
            ⬇ Orders CSV
          </a>
        </div>
      </Card>

      {r.error && <Msg error={r.error} />}
      {!r.data ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card><p className="text-xs uppercase tracking-wider text-mute">Sales</p><p className="mt-2 text-2xl font-semibold">{mmk(r.data.report.orders.salesMmk)}</p></Card>
            <Card><p className="text-xs uppercase tracking-wider text-mute">Approved</p><p className="mt-2 text-2xl font-semibold">{r.data.report.orders.approved}</p></Card>
            <Card><p className="text-xs uppercase tracking-wider text-mute">Pending</p><p className="mt-2 text-2xl font-semibold text-amber">{r.data.report.orders.pending}</p></Card>
            <Card><p className="text-xs uppercase tracking-wider text-mute">Rejected</p><p className="mt-2 text-2xl font-semibold">{r.data.report.orders.rejected}</p></Card>
          </div>

          <Card title="Partners · ဝင်ငွေခွဲဝေ">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-xs uppercase tracking-wider text-mute">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Partner</th>
                    <th className="py-2 pr-3 text-right font-medium">Revenue</th>
                    <th className="py-2 pr-3 text-right font-medium">Expense share</th>
                    <th className="py-2 pr-3 text-right font-medium">Profit</th>
                    <th className="py-2 text-right font-medium">Expenses paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {r.data.report.partners.map((p) => (
                    <tr key={p.partnerId}>
                      <td className="py-2 pr-3">{p.name}</td>
                      <td className="py-2 pr-3 text-right">{mmk(p.revenueMmk)}</td>
                      <td className="py-2 pr-3 text-right text-mute">−{mmk(p.expenseShareMmk)}</td>
                      <td className="py-2 pr-3 text-right font-semibold">{mmk(p.profitMmk)}</td>
                      <td className="py-2 text-right text-mute">{mmk(p.expensesPaidMmk)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-dim">Revenue counts approved sales in this period (by approval time), split by the revenue rule active when each order was placed.</p>
          </Card>

          <Card title="Best sellers">
            {r.data.report.products.length === 0 ? (
              <p className="text-sm text-mute">No approved sales in this period.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {r.data.report.products.map((p) => (
                  <li key={p.productId} className="flex justify-between gap-3 py-2">
                    <span>
                      {p.name} <span className="text-xs text-dim">· {PARTNER_LABEL[p.ownerPartnerId] ?? p.ownerPartnerId}</span>
                    </span>
                    <span>
                      {p.sold}× · {mmk(p.netMmk)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Shared expenses · ကုန်ကျစရိတ်">
            <Msg error={act.error} notice={act.notice} />
            <ul className="mb-4 divide-y divide-line text-sm">
              {r.data.report.expenses.length === 0 && <li className="py-2 text-mute">No expenses in this period.</li>}
              {r.data.report.expenses.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    {e.spentOn} · {e.description}
                    <span className="block text-xs text-dim">
                      paid by {PARTNER_LABEL[e.paidByPartnerId] ?? e.paidByPartnerId} · {e.split === 'equal' ? 'split 50/50' : 'payer only'}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    {mmk(e.amountMmk)}
                    {me.role !== 'viewer' && (
                      <Btn small variant="danger" disabled={act.busy} onClick={() => confirm('Delete this expense?') && act.run(() => admin.removeExpense(e.id)).then(() => r.reload())}>
                        ×
                      </Btn>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {me.role !== 'viewer' && (
              <form
                className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"
                onSubmit={(e) => {
                  e.preventDefault();
                  act
                    .run(() => admin.addExpense({ ...exp, amountMmk: Number(exp.amountMmk) }), 'Expense added.')
                    .then((ok) => ok && (setExp({ ...exp, description: '', amountMmk: '' }), r.reload()));
                }}
              >
                <input className={input} type="date" value={exp.spentOn} onChange={(e) => setExp({ ...exp, spentOn: e.target.value })} required />
                <input className={`${input} lg:col-span-2`} placeholder="What for? (e.g. Facebook ads)" value={exp.description} onChange={(e) => setExp({ ...exp, description: e.target.value })} required maxLength={200} />
                <input className={input} type="number" min={1} placeholder="MMK" value={exp.amountMmk} onChange={(e) => setExp({ ...exp, amountMmk: e.target.value })} required />
                <select className={input} value={exp.paidByPartnerId} onChange={(e) => setExp({ ...exp, paidByPartnerId: e.target.value })}>
                  {Object.entries(PARTNER_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>paid by {l}</option>
                  ))}
                </select>
                <select className={input} value={exp.split} onChange={(e) => setExp({ ...exp, split: e.target.value as 'equal' | 'payer_only' })}>
                  <option value="equal">split 50/50</option>
                  <option value="payer_only">payer only</option>
                </select>
                <Btn type="submit" variant="primary" disabled={act.busy} className="sm:col-span-2 lg:col-span-6 lg:justify-self-start">
                  Add expense
                </Btn>
              </form>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
