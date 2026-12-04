// Minimal Telegram Bot API client. Docs: https://core.telegram.org/bots/api
// `fetcher` is replaceable so tests never call Telegram.

export type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface InlineButton {
  text: string;
  callback_data: string;
}
export type InlineKeyboard = InlineButton[][];

export class TelegramError extends Error {
  constructor(
    public readonly method: string,
    message: string,
  ) {
    super(`Telegram ${method}: ${message}`);
  }
}

export class TelegramClient {
  constructor(
    private readonly token: string,
    // Wrapped in an arrow function on purpose: calling the global `fetch` as `this.fetcher(...)` makes the
    // Workers runtime throw "Illegal invocation" (wrong `this`). Found while testing on the owner's PC.
    private readonly fetcher: Fetcher = (input, init) => fetch(input, init),
  ) {}

  get configured(): boolean {
    return /^\d+:[\w-]{30,}$/.test(this.token);
  }

  async call<T = unknown>(method: string, body: Record<string, unknown> | FormData): Promise<T> {
    if (!this.configured) throw new TelegramError(method, 'bot token not configured');
    const isForm = body instanceof FormData;
    const res = await this.fetcher(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST',
      headers: isForm ? undefined : { 'content-type': 'application/json' },
      body: isForm ? body : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
    if (!data?.ok) throw new TelegramError(method, data?.description ?? `HTTP ${res.status}`);
    return data.result as T;
  }

  sendMessage(chatId: string | number, text: string, keyboard?: InlineKeyboard) {
    return this.call<{ message_id: number }>('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    });
  }

  sendPhoto(chatId: string | number, photo: Blob, fileName: string, caption: string, keyboard?: InlineKeyboard) {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('photo', photo, fileName);
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
    if (keyboard) form.append('reply_markup', JSON.stringify({ inline_keyboard: keyboard }));
    return this.call<{ message_id: number }>('sendPhoto', form);
  }

  editCaption(chatId: string | number, messageId: number, caption: string, keyboard: InlineKeyboard = []) {
    return this.call('editMessageCaption', {
      chat_id: chatId,
      message_id: messageId,
      caption,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: keyboard },
    });
  }

  editKeyboard(chatId: string | number, messageId: number, keyboard: InlineKeyboard) {
    return this.call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: keyboard } });
  }

  answerCallback(callbackQueryId: string, text: string, showAlert = false) {
    return this.call('answerCallbackQuery', { callback_query_id: callbackQueryId, text, show_alert: showAlert });
  }
}

/** Escape text for Telegram's HTML parse mode. */
export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Constant-time string comparison (for the webhook secret). */
export function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}
