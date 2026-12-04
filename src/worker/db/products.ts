import type { Lang, Localized, Platform, PartnerId, Product } from '../../shared/types';

interface ProductRow {
  id: string;
  slug: string;
  platform: Platform;
  owner_partner_id: PartnerId;
  price_mmk: number;
  sale_price_mmk: number | null;
  is_bundle: number;
  featured: number;
  accent: string;
  file_formats: string;
  is_sample: number;
}

interface TranslationRow {
  product_id: string;
  lang: Lang;
  name: string;
  tagline: string;
  description: string;
  compatibility: string;
  includes_json: string;
}

interface MediaRow {
  product_id: string;
  url: string;
  before_url: string | null;
}

function parseJsonArray(text: string): string[] {
  try {
    const v: unknown = JSON.parse(text);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** All products customers can see (status = active), with both languages and images. */
export async function listActiveProducts(db: D1Database): Promise<Product[]> {
  const [products, translations, media] = await db.batch<ProductRow | TranslationRow | MediaRow>([
    db.prepare(
      `SELECT id, slug, platform, owner_partner_id, price_mmk, sale_price_mmk, is_bundle, featured, accent, file_formats, is_sample
         FROM products WHERE status = 'active' ORDER BY sort_order, created_at`,
    ),
    db.prepare(
      `SELECT t.product_id, t.lang, t.name, t.tagline, t.description, t.compatibility, t.includes_json
         FROM product_translations t JOIN products p ON p.id = t.product_id WHERE p.status = 'active'`,
    ),
    db.prepare(
      `SELECT m.product_id, m.url, m.before_url FROM product_media m JOIN products p ON p.id = m.product_id
        WHERE p.status = 'active' AND m.kind = 'image' ORDER BY m.sort_order`,
    ),
  ]);

  const tr = new Map<string, Partial<Record<Lang, TranslationRow>>>();
  for (const row of (translations?.results ?? []) as TranslationRow[]) {
    const entry = tr.get(row.product_id) ?? {};
    entry[row.lang] = row;
    tr.set(row.product_id, entry);
  }
  const images = new Map<string, string[]>();
  const befores = new Map<string, (string | null)[]>();
  for (const row of (media?.results ?? []) as MediaRow[]) {
    images.set(row.product_id, [...(images.get(row.product_id) ?? []), row.url]);
    befores.set(row.product_id, [...(befores.get(row.product_id) ?? []), row.before_url ?? null]);
  }

  return ((products?.results ?? []) as ProductRow[]).flatMap((p): Product[] => {
    const t = tr.get(p.id);
    const en = t?.en;
    if (!en) return []; // an English name is required to show a product
    const my = t.my ?? en;
    const loc = (k: 'name' | 'tagline' | 'description' | 'compatibility'): Localized => ({ en: en[k], my: my[k] || en[k] });
    const incEn = parseJsonArray(en.includes_json);
    const incMy = parseJsonArray(my.includes_json);
    return [
      {
        id: p.id,
        slug: p.slug,
        platform: p.platform,
        ownerPartnerId: p.owner_partner_id,
        name: loc('name'),
        tagline: loc('tagline'),
        description: loc('description'),
        compatibility: loc('compatibility'),
        includes: incEn.map((line, i) => ({ en: line, my: incMy[i] || line })),
        fileFormats: parseJsonArray(p.file_formats),
        priceMmk: p.price_mmk,
        ...(p.sale_price_mmk !== null ? { salePriceMmk: p.sale_price_mmk } : {}),
        images: images.get(p.id) ?? [],
        beforeImages: befores.get(p.id) ?? [],
        accent: p.accent,
        isBundle: p.is_bundle === 1,
        featured: p.featured === 1,
        isSample: p.is_sample === 1,
      },
    ];
  });
}

export interface PricingRow {
  id: string;
  owner_partner_id: string;
  price_mmk: number;
  sale_price_mmk: number | null;
  name_en: string;
}

/** Prices and owners straight from the database — the only source of truth for checkout. */
export async function getActivePricing(db: D1Database, ids: string[]): Promise<PricingRow[]> {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  const { results } = await db
    .prepare(
      `SELECT p.id, p.owner_partner_id, p.price_mmk, p.sale_price_mmk, t.name AS name_en
         FROM products p JOIN product_translations t ON t.product_id = p.id AND t.lang = 'en'
        WHERE p.status = 'active' AND p.id IN (${placeholders})`,
    )
    .bind(...ids)
    .all<PricingRow>();
  return results;
}
