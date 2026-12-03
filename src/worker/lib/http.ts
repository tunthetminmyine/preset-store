import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** Error with a stable code the browser can react to. Message is safe to show to customers. */
export class ApiError extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function ok<T>(c: Context, data: T, status: ContentfulStatusCode = 200) {
  return c.json({ ok: true as const, data }, status);
}

export function fail(c: Context, status: ContentfulStatusCode, code: string, message: string) {
  return c.json({ ok: false as const, error: { code, message } }, status);
}
