// Rate limiting, IP hashing and image checks.

/** We never store raw IP addresses: only a salted SHA-256 (first 32 hex chars). */
export async function hashIp(ip: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Fixed-window counter in D1. Returns true if this attempt is allowed.
 * One atomic UPSERT, so two requests at the same moment are both counted.
 */
export async function rateLimit(db: D1Database, key: string, limit: number, windowSeconds: number, now = new Date()): Promise<boolean> {
  const nowIso = now.toISOString();
  const cutoff = new Date(now.getTime() - windowSeconds * 1000).toISOString();
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN window_start <= ?3 THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
       RETURNING count`,
    )
    .bind(key, nowIso, cutoff)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= limit;
}

export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';

/** Detect the real image type from the file's first bytes ("magic bytes"). Never trust the file name or browser type. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'image/png';
  if (
    b.length >= 12 &&
    String.fromCharCode(b[0]!, b[1]!, b[2]!, b[3]!) === 'RIFF' &&
    String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export const IMAGE_EXT: Record<ImageType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** App-level guard so R2 stays inside the free 10 GB (we stop at 8 GB). */
export const STORAGE_LIMIT_BYTES = 8 * 1024 ** 3;

export async function storedBytes(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      `SELECT (SELECT COALESCE(SUM(slip_bytes), 0) FROM payments) + (SELECT COALESCE(SUM(size_bytes), 0) FROM product_files WHERE removed_at IS NULL)
            + (SELECT COALESCE(SUM(size_bytes), 0) FROM product_media) AS total`,
    )
    .first<{ total: number }>();
  return row?.total ?? 0;
}
