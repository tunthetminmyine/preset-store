// Random, unguessable IDs (128 bits) for rows and URLs. Prefix makes logs readable: "ord_7k2m…".
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // Crockford base32, lowercase

export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let out = '';
  // 16 bytes = 128 bits → 26 base32 characters (5 bits each, last one partial).
  let buffer = 0;
  let bits = 0;
  for (const b of bytes) {
    buffer = (buffer << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return `${prefix}_${out}`;
}

/** Order numbers people can read out loud: PS-000128. */
export function formatOrderNo(n: number): string {
  return `PS-${String(n).padStart(6, '0')}`;
}
