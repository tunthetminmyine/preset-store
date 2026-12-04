import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useMe } from '../me';
import { admin, PARTNER_LABEL, yangonToday } from '../api';
import type { AdminUserRow, Partner, Role } from '../api';
import { Btn, Card, Field, Loading, Msg, input, useAction, useLoad } from '../ui';

function PartnerRow({ p, onSaved, readOnly }: { p: Partner; onSaved: () => void; readOnly: boolean }) {
  const [name, setName] = useState(p.name);
  const [email, setEmail] = useState(p.email ?? '');
  const act = useAction();
  return (
    <form
      className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        act.run(() => admin.savePartner(p.id, { name, email }), 'Saved.').then(onSaved);
      }}
    >
      <input className={input} value={name} onChange={(e) => setName(e.target.value)} disabled={readOnly} required aria-label={`${PARTNER_LABEL[p.id]} partner name`} />
      <input className={input} type="email" value={email} placeholder="email (optional)" onChange={(e) => setEmail(e.target.value)} disabled={readOnly} />
      {!readOnly && <Btn small type="submit" disabled={act.busy}>Save</Btn>}
      <div className="sm:col-span-3"><Msg error={act.error} /></div>
    </form>
  );
}

function AdminRow({ a, onSaved }: { a: AdminUserRow; onSaved: () => void }) {
  const [v, setV] = useState(a);
  const act = useAction();
  return (
    <form
      className="grid items-center gap-2 py-3 md:grid-cols-[1fr_1.4fr_auto_auto_auto_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        act.run(() => admin.saveAdmin(a.id, { email: v.email, name: v.name, role: v.role, partnerId: v.partnerId, isActive: v.isActive }), 'Saved.').then((ok) => ok && onSaved());
      }}
    >
      <input className={input} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required />
      <input className={input} type="email" placeholder={a.telegram ? 'Google email for dashboard login' : 'email'} value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} required />
      <select className={input} value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as Role })}>
        <option value="owner">owner</option>
        <option value="partner">partner</option>
        <option value="viewer">viewer</option>
      </select>
      <select className={input} value={v.partnerId ?? ''} onChange={(e) => setV({ ...v, partnerId: e.target.value || null })}>
        <option value="">—</option>
        {Object.entries(PARTNER_LABEL).map(([id, l]) => (
          <option key={id} value={id}>{l}</option>
        ))}
      </select>
      <label className="flex items-center gap-1 text-sm">
        <input type="checkbox" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} /> active
      </label>
      <Btn small type="submit" disabled={act.busy}>Save</Btn>
      <span className="text-xs text-dim md:col-span-6">
        {a.telegram ? 'Telegram ✓ (can approve in the group)' : 'Dashboard only'}
        {act.error && <span className="ml-2 text-danger">{act.error}</span>}
        {act.notice && <span className="ml-2 text-ok">{act.notice}</span>}
      </span>
    </form>
  );
}

export function SettingsPage() {
  const me = useMe();
  const s = useLoad(() => admin.settings(), []);
  const admins = useLoad(() => (me.role === 'owner' ? admin.admins() : Promise.resolve({ admins: [] })), [me.role]);
  const act = useAction();
  const qr = useAction();
  const rule = useAction();
  const add = useAction();
  const [form, setForm] = useState({ kbzpayAccountName: '', kbzpayPhone: '', downloadLinkDays: 7, downloadMaxPerFile: 10 });
  const [qrKey, setQrKey] = useState(0);
  const [newRule, setNewRule] = useState({ ownerSharePct: 100, effectiveFrom: yangonToday(), name: '' });
  const [newAdmin, setNewAdmin] = useState({ email: '', name: '', role: 'partner' as Role, partnerId: 'partner_lightroom' as string | null, isActive: true });
  const readOnly = me.role === 'viewer';

  useEffect(() => {
    if (s.data)
      setForm({ kbzpayAccountName: s.data.kbzpay.accountName, kbzpayPhone: s.data.kbzpay.phone, downloadLinkDays: s.data.downloads.linkDays, downloadMaxPerFile: s.data.downloads.maxPerFile });
  }, [s.data]);

  if (!s.data) return s.error ? <Msg error={s.error} /> : <Loading />;

  const uploadQr = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (await qr.run(() => admin.uploadQr(f), 'QR updated.')) setQrKey(Date.now());
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold">Settings</h1>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="KBZPay (shown at checkout)">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              act.run(() => admin.saveSettings(form), 'Saved.').then(s.reload);
            }}
          >
            <fieldset disabled={readOnly} className="space-y-3">
              <Field label="Account name">
                <input className={input} value={form.kbzpayAccountName} onChange={(e) => setForm({ ...form, kbzpayAccountName: e.target.value })} />
              </Field>
              <Field label="Phone number" hint="Leave empty to show only the QR code.">
                <input className={input} value={form.kbzpayPhone} onChange={(e) => setForm({ ...form, kbzpayPhone: e.target.value })} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Download link valid (days)">
                  <input className={input} type="number" min={1} max={90} value={form.downloadLinkDays} onChange={(e) => setForm({ ...form, downloadLinkDays: Number(e.target.value) })} />
                </Field>
                <Field label="Downloads per file">
                  <input className={input} type="number" min={1} max={100} value={form.downloadMaxPerFile} onChange={(e) => setForm({ ...form, downloadMaxPerFile: Number(e.target.value) })} />
                </Field>
              </div>
              <Msg error={act.error} notice={act.notice} />
              {!readOnly && <Btn type="submit" variant="primary" disabled={act.busy}>Save</Btn>}
            </fieldset>
          </form>
        </Card>

        <Card title="KBZPay QR code">
          {s.data.kbzpay.hasQr || qrKey ? (
            <img src={`/api/kbzpay-qr?v=${qrKey}`} alt="KBZPay QR" className="mb-3 max-h-64 rounded-xl bg-white p-2" />
          ) : (
            <p className="mb-3 text-sm text-danger">No QR uploaded — customers can’t pay without it.</p>
          )}
          <Msg error={qr.error} notice={qr.notice} />
          {!readOnly && (
            <label className={`btn btn-ghost mt-2 cursor-pointer ${qr.busy ? 'pointer-events-none opacity-50' : ''}`}>
              {qr.busy ? 'Uploading…' : 'Replace QR image'}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={uploadQr} />
            </label>
          )}
          <p className="mt-3 text-xs text-dim">Telegram group: {s.data.telegram.chatLinked ? 'linked ✓' : 'not linked'}</p>
        </Card>

        <Card title="Partners">
          <div className="space-y-3">
            {s.data.partners.map((p) => (
              <PartnerRow key={p.id} p={p} onSaved={s.reload} readOnly={readOnly} />
            ))}
          </div>
        </Card>

        <Card title="Revenue split · ဝင်ငွေခွဲပုံ">
          <ul className="mb-4 space-y-1 text-sm">
            {s.data.revenueRules.map((r, i) => (
              <li key={r.id} className={i === 0 ? '' : 'text-dim'}>
                From {new Date(r.effectiveFrom).toLocaleDateString('en-GB', { timeZone: 'Asia/Yangon', day: 'numeric', month: 'short', year: 'numeric' })}: product owner keeps <b>{r.ownerSharePct}%</b>, the other partner gets {100 - r.ownerSharePct}%
              </li>
            ))}
          </ul>
          {me.role === 'owner' && (
            <form
              className="grid gap-2 sm:grid-cols-[auto_auto_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                rule.run(() => admin.addRevenueRule(newRule), 'New split saved. Older orders keep their old split.').then(s.reload);
              }}
            >
              <Field label="Owner keeps %">
                <input className={input} type="number" min={0} max={100} value={newRule.ownerSharePct} onChange={(e) => setNewRule({ ...newRule, ownerSharePct: Number(e.target.value) })} />
              </Field>
              <Field label="Starting">
                <input className={input} type="date" min={yangonToday()} value={newRule.effectiveFrom} onChange={(e) => setNewRule({ ...newRule, effectiveFrom: e.target.value })} />
              </Field>
              <Btn type="submit" className="self-end" disabled={rule.busy}>Add new split</Btn>
              <div className="sm:col-span-3"><Msg error={rule.error} notice={rule.notice} /></div>
            </form>
          )}
        </Card>
      </div>

      {me.role === 'owner' && (
        <Card title="Admins (who can open this dashboard)">
          <p className="mb-2 text-sm text-mute">
            Use each person’s <b>Google account email</b> — that’s how they sign in. Roles: owner = everything · partner = everything except this list · viewer = look only.
          </p>
          {!admins.data ? (
            <Loading />
          ) : (
            <div className="divide-y divide-line">
              {admins.data.admins.map((a) => (
                <AdminRow key={a.id} a={a} onSaved={admins.reload} />
              ))}
            </div>
          )}
          <form
            className="mt-4 grid items-end gap-2 border-t border-line pt-4 md:grid-cols-[1fr_1.4fr_auto_auto_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              add.run(() => admin.addAdmin(newAdmin), 'Added. Also add this email to the Cloudflare Access policy.').then((ok) => ok && (setNewAdmin({ ...newAdmin, email: '', name: '' }), admins.reload()));
            }}
          >
            <input className={input} placeholder="Name" value={newAdmin.name} onChange={(e) => setNewAdmin({ ...newAdmin, name: e.target.value })} required />
            <input className={input} type="email" placeholder="Google email" value={newAdmin.email} onChange={(e) => setNewAdmin({ ...newAdmin, email: e.target.value })} required />
            <select className={input} value={newAdmin.role} onChange={(e) => setNewAdmin({ ...newAdmin, role: e.target.value as Role })}>
              <option value="partner">partner</option>
              <option value="viewer">viewer</option>
              <option value="owner">owner</option>
            </select>
            <select className={input} value={newAdmin.partnerId ?? ''} onChange={(e) => setNewAdmin({ ...newAdmin, partnerId: e.target.value || null })}>
              <option value="">—</option>
              {Object.entries(PARTNER_LABEL).map(([id, l]) => (
                <option key={id} value={id}>{l}</option>
              ))}
            </select>
            <Btn type="submit" variant="primary" disabled={add.busy}>Add admin</Btn>
            <div className="md:col-span-5"><Msg error={add.error} notice={add.notice} /></div>
          </form>
        </Card>
      )}
    </div>
  );
}
