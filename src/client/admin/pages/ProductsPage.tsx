import { Link } from '../../lib/router';
import { useMe } from '../me';
import { admin, mmk, PARTNER_LABEL } from '../api';
import { Badge, Card, Loading, Msg, useLoad } from '../ui';

export function ProductsPage() {
  const me = useMe();
  const list = useLoad(() => admin.products(), []);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Products</h1>
        {me.role !== 'viewer' && (
          <Link to="/admin/products/new" className="btn btn-primary">
            + New product
          </Link>
        )}
      </div>
      {list.error && <Msg error={list.error} />}
      {!list.data ? (
        <Loading />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.data.products.map((p) => (
            <Link key={p.id} to={`/admin/products/${p.id}`} className="group block">
              <Card className="h-full transition group-hover:border-paper/40">
                <div className="flex gap-4">
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-ink-3" style={{ borderBottom: `3px solid ${p.accent}` }}>
                    {p.images[0] && <img src={p.images[0].url} alt="" className="h-full w-full object-cover" loading="lazy" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate font-medium">{p.en?.name ?? p.slug}</p>
                      <Badge status={p.status} />
                    </div>
                    <p className="text-xs text-mute">
                      {PARTNER_LABEL[p.ownerPartnerId] ?? p.ownerPartnerId}
                      {p.isBundle ? ' · bundle' : ''}
                      {p.isSample ? ' · sample' : ''}
                    </p>
                    <p className="mt-1 text-sm">
                      {p.salePriceMmk !== null ? (
                        <>
                          <s className="mr-1 text-dim">{mmk(p.priceMmk)}</s>
                          {mmk(p.salePriceMmk)}
                        </>
                      ) : (
                        mmk(p.priceMmk)
                      )}
                    </p>
                    <p className="mt-1 text-xs text-dim">
                      {p.isBundle ? `${p.bundleItems.length} products` : `${p.files.length} file${p.files.length === 1 ? '' : 's'}`} · {p.sold} sold
                      {!p.isBundle && p.files.length === 0 && <span className="text-danger"> · no download file!</span>}
                    </p>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
