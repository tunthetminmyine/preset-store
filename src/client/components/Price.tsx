import { formatMmk, unitPrice } from '../../shared/pricing';

export function Price({ priceMmk, salePriceMmk, large = false }: { priceMmk: number; salePriceMmk?: number; large?: boolean }) {
  const now = unitPrice({ id: '', priceMmk, salePriceMmk });
  const onSale = now < priceMmk;
  return (
    <span className="inline-flex items-baseline gap-2">
      <span className={`${large ? 'text-2xl' : 'text-base'} font-medium text-paper tabular-nums`}>{formatMmk(now)}</span>
      {onSale && <s className={`${large ? 'text-base' : 'text-sm'} text-dim tabular-nums`}>{formatMmk(priceMmk)}</s>}
    </span>
  );
}
