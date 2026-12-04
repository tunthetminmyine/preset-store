import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Link, useRouter } from '../../lib/router';
import { useMe } from '../me';
import { admin, bytes, PARTNER_LABEL } from '../api';
import type { AdminProduct, ProductInput, Translation } from '../api';
import { Btn, Card, Field, Loading, Msg, input, useAction, useLoad } from '../ui';

const MAX_FILE = 95 * 1024 * 1024;
const emptyTr: Translation = { name: '', tagline: '', description: '', compatibility: '', includes: [] };
const blank: ProductInput = {
  slug: '',
  platform: 'lightroom',
  ownerPartnerId: 'partner_lightroom',
  priceMmk: 0,
  salePriceMmk: null,
  status: 'draft',
  isBundle: false,
  bundleItems: [],
  featured: false,
  sortOrder: 100,
  accent: '#e8a756',
  fileFormats: [],
  en: { ...emptyTr },
  my: { ...emptyTr },
};

function toInput(p: AdminProduct): ProductInput {
  return {
    slug: p.slug,
    platform: p.platform,
    ownerPartnerId: p.ownerPartnerId,
    priceMmk: p.priceMmk,
    salePriceMmk: p.salePriceMmk,
    status: p.status,
    isBundle: p.isBundle,
    bundleItems: p.bundleItems,
    featured: p.featured,
    sortOrder: p.sortOrder,
    accent: p.accent,
    fileFormats: p.fileFormats,
    en: p.en ?? { ...emptyTr },
    my: p.my ?? { ...emptyTr },
  };
}

const slugify = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

function TrFields({ lang, value, onChange }: { lang: 'en' | 'my'; value: Partial<Translation>; onChange: (v: Partial<Translation>) => void }) {
  const my = lang === 'my';
  const set = (k: keyof Translation) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className={`space-y-3 ${my ? 'font-my' : ''}`}>
      <Field label={my ? 'Name (Burmese)' : 'Name *'}>
        <input className={input} value={value.name ?? ''} onChange={set('name')} required={!my} maxLength={120} />
      </Field>
      <Field label="Tagline" hint="One short line under the name.">
        <input className={input} value={value.tagline ?? ''} onChange={set('tagline')} maxLength={200} />
      </Field>
      <Field label="Description">
        <textarea className={`${input} min-h-28`} value={value.description ?? ''} onChange={set('description')} maxLength={4000} />
      </Field>
      <Field label="Works with" hint="e.g. Lightroom Classic, Lightroom mobile">
        <input className={input} value={value.compatibility ?? ''} onChange={set('compatibility')} maxLength={300} />
      </Field>
      <Field label="What’s included" hint="One item per line.">
        <textarea
          className={`${input} min-h-24`}
          value={(value.includes ?? []).join('\n')}
          onChange={(e) => onChange({ ...value, includes: e.target.value.split('\n') })}
        />
      </Field>
    </div>
  );
}

export function ProductEditPage({ id }: { id: string | null }) {
  const me = useMe();
  const { navigate } = useRouter();
  const all = useLoad(() => admin.products(), [id]);
  const product = id ? all.data?.products.find((p) => p.id === id) ?? null : null;
  const [form, setForm] = useState<ProductInput>(blank);
  const [slugTouched, setSlugTouched] = useState(!!id);
  const [formats, setFormats] = useState('');
  const act = useAction();
  const files = useAction();
  const readOnly = me.role === 'viewer';

  useEffect(() => {
    if (product) {
      setForm(toInput(product));
      setFormats(product.fileFormats.join(', '));
    }
    // Only when a different product loads (not after each save of the same one).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id, product?.updatedAt]);

  if (!all.data) return all.error ? <Msg error={all.error} /> : <Loading />;
  if (id && !product) return <Msg error="Product not found." />;

  const set = <K extends keyof ProductInput>(k: K, v: ProductInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const others = all.data.products.filter((p) => p.id !== id && !p.isBundle);

  const save = async (status?: ProductInput['status']) => {
    const clean = (t: Partial<Translation>) => ({ ...t, includes: (t.includes ?? []).map((x) => x.trim()).filter(Boolean) });
    const body: ProductInput = {
      ...form,
      status: status ?? form.status,
      fileFormats: formats.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean),
      en: clean(form.en) as Translation,
      my: clean(form.my),
    };
    if (!id) {
      const ok = await act.run(async () => {
        const r = await admin.createProduct(body);
        navigate(`/admin/products/${r.id}`, { replace: true });
      });
      if (ok) act.setNotice('Saved as draft. Now upload the download file(s) and images, then press “Publish”.');
      return;
    }
    await act.run(() => admin.updateProduct(id, body), status === 'active' ? 'Published — it’s live in the shop.' : 'Saved.');
    all.reload();
  };

  const upload = (kind: 'file' | 'image') => async (e: ChangeEvent<HTMLInputElement>) => {
    const list = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!id || !list.length) return;
    for (const f of list) {
      if (kind === 'file' && f.size > MAX_FILE) {
        files.setError(`${f.name} is ${bytes(f.size)} — the limit is 95 MB. Zip it smaller or split it.`);
        return;
      }
      const ok = await files.run(() => (kind === 'file' ? admin.uploadFile(id, f) : admin.uploadImage(id, f)), `Uploaded ${f.name}.`);
      if (!ok) break;
    }
    all.reload();
  };

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/admin/products" className="text-sm text-mute hover:text-paper">← Products</Link>
        <h1 className="text-2xl font-semibold">{id ? form.en.name || 'Product' : 'New product'}</h1>
        {product && (
          <a href={`/products/${product.slug}`} target="_blank" rel="noreferrer" className="text-sm text-mute hover:text-paper">
            View in shop ↗
          </a>
        )}
      </div>
      <Msg error={act.error} notice={act.notice} />

      <fieldset disabled={readOnly || act.busy} className="grid gap-5 lg:grid-cols-2">
        <Card title="English (required)">
          <TrFields
            lang="en"
            value={form.en}
            onChange={(v) => {
              setForm((f) => ({ ...f, en: { ...f.en, ...v } }));
              if (!slugTouched && v.name !== undefined) set('slug', slugify(v.name));
            }}
          />
        </Card>
        <Card title="မြန်မာ (Burmese)">
          <TrFields lang="my" value={form.my} onChange={(v) => setForm((f) => ({ ...f, my: { ...f.my, ...v } }))} />
          <p className="mt-2 text-xs text-dim">Empty fields show the English text.</p>
        </Card>

        <Card title="Price & details" className="lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Platform">
              <select className={input} value={form.platform} onChange={(e) => set('platform', e.target.value as ProductInput['platform'])}>
                <option value="lightroom">Lightroom</option>
                <option value="resolve">DaVinci Resolve</option>
              </select>
            </Field>
            <Field label="Owner (gets the revenue)">
              <select className={input} value={form.ownerPartnerId} onChange={(e) => set('ownerPartnerId', e.target.value)}>
                {Object.entries(PARTNER_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>{l} partner</option>
                ))}
              </select>
            </Field>
            <Field label="Price (MMK) *">
              <input className={input} type="number" min={0} step={500} value={form.priceMmk} onChange={(e) => set('priceMmk', Number(e.target.value))} required />
            </Field>
            <Field label="Sale price (MMK)" hint="Leave empty for no sale.">
              <input
                className={input}
                type="number"
                min={0}
                step={500}
                value={form.salePriceMmk ?? ''}
                onChange={(e) => set('salePriceMmk', e.target.value === '' ? null : Number(e.target.value))}
              />
            </Field>
            <Field label="Web address" hint={`preset.taggerth.com/products/${form.slug || '…'}`}>
              <input
                className={input}
                value={form.slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  set('slug', slugify(e.target.value));
                }}
                required
              />
            </Field>
            <Field label="File formats" hint="Comma separated, e.g. XMP, DNG">
              <input className={input} value={formats} onChange={(e) => setFormats(e.target.value)} />
            </Field>
            <Field label="Sort order" hint="Smaller numbers show first.">
              <input className={input} type="number" value={form.sortOrder} onChange={(e) => set('sortOrder', Number(e.target.value))} />
            </Field>
            <Field label="Accent colour">
              <input className={`${input} h-[42px] p-1`} type="color" value={form.accent} onChange={(e) => set('accent', e.target.value)} />
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap gap-6 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.featured} onChange={(e) => set('featured', e.target.checked)} /> Featured on home page
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.isBundle} onChange={(e) => set('isBundle', e.target.checked)} /> This is a bundle
            </label>
          </div>
          {form.isBundle && (
            <div className="mt-4">
              <p className="mb-2 text-sm font-medium">Products in this bundle (buyers get all their files)</p>
              <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                {others.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.bundleItems.includes(p.id)}
                      onChange={(e) => set('bundleItems', e.target.checked ? [...form.bundleItems, p.id] : form.bundleItems.filter((b) => b !== p.id))}
                    />
                    {p.en?.name ?? p.slug} <span className="text-xs text-dim">({p.status})</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </Card>
      </fieldset>

      {!readOnly && (
        <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t border-line bg-ink/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
          <span className="mr-auto text-sm text-mute">
            Status: <b className="text-paper">{form.status}</b>
          </span>
          <Btn type="submit" variant="primary" disabled={act.busy}>{id ? 'Save' : 'Save draft'}</Btn>
          {id && form.status !== 'active' && (
            <Btn variant="ok" disabled={act.busy} onClick={() => save('active')}>Publish</Btn>
          )}
          {id && form.status === 'active' && (
            <Btn disabled={act.busy} onClick={() => save('draft')}>Hide (draft)</Btn>
          )}
          {id && form.status !== 'archived' && (
            <Btn variant="danger" disabled={act.busy} onClick={() => confirm('Archive this product? It disappears from the shop; past buyers keep their downloads.') && save('archived')}>
              Archive
            </Btn>
          )}
        </div>
      )}

      {product && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title={product.isBundle ? 'Download files (optional for bundles)' : 'Download files · ဝယ်သူရမည့်ဖိုင်'}>
            <Msg error={files.error} notice={files.notice} />
            <ul className="my-3 divide-y divide-line text-sm">
              {product.files.length === 0 && <li className="py-2 text-mute">No files yet.</li>}
              {product.files.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0 truncate">
                    {f.fileName} <span className="text-xs text-dim">· {bytes(f.sizeBytes)}</span>
                  </span>
                  {!readOnly && (
                    <Btn small variant="danger" disabled={files.busy} onClick={() => confirm(`Remove ${f.fileName}? New downloads will no longer include it.`) && files.run(() => admin.removeFile(product.id, f.id), 'Removed.').then(() => all.reload())}>
                      Remove
                    </Btn>
                  )}
                </li>
              ))}
            </ul>
            {!readOnly && (
              <label className={`btn btn-ghost cursor-pointer ${files.busy ? 'pointer-events-none opacity-50' : ''}`}>
                {files.busy ? 'Uploading…' : '+ Upload file(s)'}
                <input type="file" multiple className="sr-only" onChange={upload('file')} />
              </label>
            )}
            <p className="mt-2 text-xs text-dim">Zip, XMP, DNG, CUBE, DRX, PDF … up to 95 MB each. Kept private — only paying customers can download.</p>
          </Card>

          <Card title="Preview images">
            <div className="my-3 grid grid-cols-3 gap-2">
              {product.images.map((img, i) => (
                <div key={img.id} className="group relative overflow-hidden rounded-xl border border-line">
                  <img src={img.url} alt="" className="aspect-[4/5] w-full object-cover" />
                  {i === 0 && <span className="absolute left-1 top-1 rounded bg-ink/80 px-1.5 text-[10px]">cover</span>}
                  {img.beforeUrl && (
                    <img src={img.beforeUrl} alt="" title="Before image" className="absolute right-1 top-1 h-8 w-8 rounded border border-paper/60 object-cover" />
                  )}
                  {!readOnly && (
                    <div className="absolute inset-x-0 bottom-0 flex flex-wrap justify-between gap-x-2 bg-ink/85 p-1">
                      {i > 0 ? (
                        <button type="button" className="text-[11px] hover:text-amber" onClick={() => files.run(() => admin.coverImage(product.id, img.id)).then(() => all.reload())}>
                          Make cover
                        </button>
                      ) : (
                        <span />
                      )}
                      <label className="cursor-pointer text-[11px] hover:text-amber" title="Upload the ungraded original for the before/after slider">
                        {img.beforeUrl ? 'Change before' : '+ Before'}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="sr-only"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void files.run(() => admin.uploadBefore(product.id, img.id, f), 'Before image saved.').then(() => all.reload());
                          }}
                        />
                      </label>
                      {img.beforeUrl && (
                        <button type="button" className="text-[11px] text-mute hover:text-danger" onClick={() => files.run(() => admin.removeBefore(product.id, img.id)).then(() => all.reload())}>
                          − Before
                        </button>
                      )}
                      <button type="button" className="text-[11px] text-danger" onClick={() => confirm('Remove this image?') && files.run(() => admin.removeImage(product.id, img.id)).then(() => all.reload())}>
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {!readOnly && (
              <label className={`btn btn-ghost cursor-pointer ${files.busy ? 'pointer-events-none opacity-50' : ''}`}>
                + Upload images
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={upload('image')} />
              </label>
            )}
            <p className="mt-2 text-xs text-dim">
              JPG / PNG / WebP, under 5 MB (about 2000 px wide is plenty). Public. Upload the <b>graded</b> photo here, then “+ Before” with the
              ungraded original of the same photo — the shop then shows a real before/after slider. Without a before image the shop shows the photo only.
            </p>
          </Card>
        </div>
      )}
    </form>
  );
}
