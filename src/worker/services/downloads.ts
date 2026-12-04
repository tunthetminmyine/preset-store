// Download links: one random token per order (stored only as a SHA-256 hash), valid for a limited time,
// each file downloadable a limited number of times. Files stream from the private PRODUCTS bucket.
import { randomToken, sha256Hex } from '../lib/crypto';
import { newId } from '../lib/ids';

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

async function numberSetting(db: D1Database, key: string, fallback: number): Promise<number> {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(key).first<{ value: string }>();
  const n = Number(row?.value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export async function downloadLimits(db: D1Database) {
  return { days: await numberSetting(db, 'download_link_days', 7), maxPerFile: await numberSetting(db, 'download_max_per_file', 10) };
}

/**
 * Create a new download link for an order and revoke any older ones.
 * Returns the raw token (only ever shown in the email) — the database keeps just its hash.
 */
export async function issueDownloadToken(db: D1Database, orderId: string, now = new Date()): Promise<{ id: string; token: string; expiresAt: string }> {
  const { days } = await downloadLimits(db);
  const token = randomToken();
  const id = newId('dlt');
  const expiresAt = new Date(now.getTime() + days * 24 * 3600 * 1000).toISOString();
  await db.batch([
    db.prepare(`UPDATE download_tokens SET revoked_at = ? WHERE order_id = ? AND revoked_at IS NULL`).bind(now.toISOString(), orderId),
    db
      .prepare(`INSERT INTO download_tokens (id, order_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(id, orderId, await sha256Hex(token), expiresAt, now.toISOString()),
  ]);
  return { id, token, expiresAt };
}

export interface DownloadFile {
  fileId: string;
  orderItemId: string;
  productName: string;
  fileName: string;
  sizeBytes: number;
  used: number;
  remaining: number;
}

export type TokenState =
  | { ok: true; tokenId: string; orderId: string; publicNo: string; lang: 'en' | 'my'; expiresAt: string; maxPerFile: number; files: DownloadFile[] }
  | { ok: false; reason: 'invalid' | 'expired' | 'revoked' | 'not_paid' };

/** Look up a token and list the files it unlocks (with remaining download counts). */
export async function resolveDownloadToken(db: D1Database, token: string, now = new Date()): Promise<TokenState> {
  if (!TOKEN_PATTERN.test(token)) return { ok: false, reason: 'invalid' };
  const row = await db
    .prepare(
      `SELECT t.id, t.order_id, t.expires_at, t.revoked_at, o.public_no, o.lang, o.payment_status
         FROM download_tokens t JOIN orders o ON o.id = t.order_id WHERE t.token_hash = ?`,
    )
    .bind(await sha256Hex(token))
    .first<{ id: string; order_id: string; expires_at: string; revoked_at: string | null; public_no: string; lang: 'en' | 'my'; payment_status: string }>();
  if (!row) return { ok: false, reason: 'invalid' };
  if (row.revoked_at) return { ok: false, reason: 'revoked' };
  if (row.expires_at <= now.toISOString()) return { ok: false, reason: 'expired' };
  if (row.payment_status !== 'approved') return { ok: false, reason: 'not_paid' };

  const { maxPerFile } = await downloadLimits(db);
  // Files of every product in the order. For a bundle, the files of the bundled products are included too.
  const { results } = await db
    .prepare(
      `SELECT f.id AS file_id, oi.id AS order_item_id, oi.product_name, f.file_name, f.size_bytes,
              (SELECT COUNT(*) FROM download_events e
                 JOIN download_tokens dt ON dt.id = e.token_id
                WHERE dt.order_id = oi.order_id AND e.file_id = f.id) AS used
         FROM order_items oi
         JOIN product_files f ON f.product_id = oi.product_id
                              OR f.product_id IN (SELECT product_id FROM bundle_items WHERE bundle_id = oi.product_id)
        WHERE oi.order_id = ? AND f.removed_at IS NULL
        GROUP BY f.id
        ORDER BY oi.rowid, f.file_name`,
    )
    .bind(row.order_id)
    .all<{ file_id: string; order_item_id: string; product_name: string; file_name: string; size_bytes: number; used: number }>();

  return {
    ok: true,
    tokenId: row.id,
    orderId: row.order_id,
    publicNo: row.public_no,
    lang: row.lang,
    expiresAt: row.expires_at,
    maxPerFile,
    files: results.map((r) => ({
      fileId: r.file_id,
      orderItemId: r.order_item_id,
      productName: r.product_name,
      fileName: r.file_name,
      sizeBytes: r.size_bytes,
      used: r.used,
      remaining: Math.max(0, maxPerFile - r.used),
    })),
  };
}

/**
 * Count a download and return the R2 key, or null if this file is not allowed / used up.
 * The insert is conditional, so two clicks at the same moment can't exceed the limit.
 */
export async function recordDownload(db: D1Database, state: Extract<TokenState, { ok: true }>, fileId: string): Promise<{ r2Key: string; fileName: string } | null> {
  const file = state.files.find((f) => f.fileId === fileId);
  if (!file) return null;
  const res = await db
    .prepare(
      `INSERT INTO download_events (id, token_id, order_item_id, file_id)
       SELECT ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM download_events e JOIN download_tokens dt ON dt.id = e.token_id
                WHERE dt.order_id = ? AND e.file_id = ?) < ?`,
    )
    .bind(newId('dle'), state.tokenId, file.orderItemId, fileId, state.orderId, fileId, state.maxPerFile)
    .run();
  if (res.meta.changes !== 1) return null;
  const row = await db.prepare(`SELECT r2_key, file_name FROM product_files WHERE id = ?`).bind(fileId).first<{ r2_key: string; file_name: string }>();
  return row ? { r2Key: row.r2_key, fileName: row.file_name } : null;
}
