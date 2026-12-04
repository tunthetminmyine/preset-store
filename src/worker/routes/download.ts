// /download/:token          → landing page listing the files (opening it downloads nothing: email
//                              link scanners that "visit" links can't use up downloads)
// POST /download/:token/:file → streams one file, if the link is valid and the file has downloads left.
import { resolveDownloadToken, recordDownload } from '../services/downloads';
import type { TokenState } from '../services/downloads';

const STORE = 'Preset Store';
const SUPPORT = 'hello@taggerth.com';

const T = {
  en: {
    title: 'Your downloads',
    order: 'Order',
    validUntil: 'Link valid until',
    left: (n: number, max: number) => `${n} of ${max} downloads left`,
    download: 'Download',
    usedUp: 'Download limit reached',
    noFiles: 'Files for this order are being prepared. Please try again later or contact us.',
    invalid: 'This download link is not valid.',
    expired: 'This download link has expired.',
    revoked: 'This download link was replaced by a newer one. Please use the link in your latest email.',
    not_paid: 'This order is not approved yet.',
    help: `Need help? Email ${SUPPORT} with your order number.`,
    tip: 'Tip: download on a computer if a large file fails on your phone.',
  },
  my: {
    title: 'သင့်ဒေါင်းလုဒ်များ',
    order: 'မှာယူမှု',
    validUntil: 'လင့်ခ် သက်တမ်း',
    left: (n: number, max: number) => `${max} ကြိမ်တွင် ${n} ကြိမ် ကျန်သည်`,
    download: 'ဒေါင်းလုဒ်',
    usedUp: 'ဒေါင်းလုဒ် အကြိမ်ရေ ပြည့်သွားပါပြီ',
    noFiles: 'ဤမှာယူမှု၏ ဖိုင်များကို ပြင်ဆင်နေဆဲဖြစ်သည်။ နောက်မှ ထပ်ကြိုးစားပါ သို့မဟုတ် ဆက်သွယ်ပါ။',
    invalid: 'ဤဒေါင်းလုဒ်လင့်ခ် မမှန်ကန်ပါ။',
    expired: 'ဤဒေါင်းလုဒ်လင့်ခ် သက်တမ်းကုန်သွားပါပြီ။',
    revoked: 'ဤလင့်ခ်ကို လင့်ခ်အသစ်ဖြင့် အစားထိုးထားပါသည်။ နောက်ဆုံးရ အီးမေးလ်ထဲမှ လင့်ခ်ကို သုံးပါ။',
    not_paid: 'ဤမှာယူမှု အတည်မပြုရသေးပါ။',
    help: `အကူအညီလိုပါက မှာယူမှုနံပါတ်နှင့်အတူ ${SUPPORT} သို့ အီးမေးလ်ပို့ပါ။`,
    tip: 'ဖုန်းဖြင့် ဖိုင်ကြီးများ မရပါက ကွန်ပျူတာဖြင့် ဒေါင်းလုဒ်ဆွဲပါ။',
  },
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function size(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function page(lang: 'en' | 'my', body: string, status = 200): Response {
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(T[lang].title)} — ${STORE}</title>
<style>
body{margin:0;background:#0d0c0b;color:#f3ede4;font-family:system-ui,-apple-system,'Segoe UI','Noto Sans Myanmar',sans-serif;line-height:${lang === 'my' ? 1.8 : 1.5}}
main{max-width:640px;margin:0 auto;padding:40px 20px}
h1{font-family:Georgia,'Noto Sans Myanmar',serif;font-weight:400;font-size:34px;margin:0 0 6px}
.muted{color:#a79e93;font-size:14px}.card{border:1px solid #2e2a27;border-radius:18px;padding:18px;margin-top:14px;display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.name{font-weight:600}.file{color:#a79e93;font-size:13px;word-break:break-all}
button{background:#f3ede4;color:#0d0c0b;border:0;border-radius:999px;padding:10px 18px;font-size:14px;font-weight:600;cursor:pointer}
button:hover{background:#e8a756}button[disabled]{opacity:.4;cursor:not-allowed}
.note{margin-top:28px;font-size:13px;color:#a79e93}.err{border:1px solid #e2735f55;background:#e2735f15;color:#f3c1b6;padding:16px;border-radius:14px;margin-top:20px}
.brand{color:#e8a756;letter-spacing:.2em;font-size:12px;text-transform:uppercase}
</style></head><body><main><p class="brand">${STORE}</p>${body}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer', // the token is in the URL: never leak it to other sites
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

function errorPage(state: Extract<TokenState, { ok: false }>, lang: 'en' | 'my' = 'en'): Response {
  const t = T[lang];
  return page(lang, `<h1>${esc(t.title)}</h1><div class="err">${esc(t[state.reason])}<br>${esc(T.my[state.reason])}</div><p class="note">${esc(t.help)}</p>`, state.reason === 'invalid' ? 404 : 410);
}

function yangonDate(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Yangon', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export async function handleDownload(request: Request, env: Env, url: URL): Promise<Response> {
  const parts = url.pathname.split('/').filter(Boolean); // ["download", token, fileId?]
  const token = parts[1] ?? '';
  const fileId = parts[2];

  if (request.method === 'GET' && !fileId) {
    const state = await resolveDownloadToken(env.DB, token);
    if (!state.ok) return errorPage(state);
    const t = T[state.lang];
    const files = state.files
      .map(
        (f) => `<div class="card"><div><div class="name">${esc(f.productName)}</div><div class="file">${esc(f.fileName)} · ${size(f.sizeBytes)}</div>
<div class="muted">${esc(f.remaining > 0 ? t.left(f.remaining, state.maxPerFile) : t.usedUp)}</div></div>
<form method="post" action="/download/${esc(token)}/${esc(f.fileId)}"><button type="submit"${f.remaining > 0 ? '' : ' disabled'}>⬇ ${esc(t.download)}</button></form></div>`,
      )
      .join('');
    return page(
      state.lang,
      `<h1>${esc(t.title)}</h1><p class="muted">${esc(t.order)} ${esc(state.publicNo)} · ${esc(t.validUntil)} ${esc(yangonDate(state.expiresAt))} (Yangon)</p>
${files || `<div class="err">${esc(t.noFiles)}</div>`}<p class="note">${esc(t.tip)}<br>${esc(t.help)}</p>`,
    );
  }

  if (request.method === 'POST' && fileId) {
    const state = await resolveDownloadToken(env.DB, token);
    if (!state.ok) return errorPage(state);
    if (!state.files.some((f) => f.fileId === fileId)) return errorPage({ ok: false, reason: 'invalid' }, state.lang);
    const allowed = await recordDownload(env.DB, state, fileId);
    if (!allowed) return page(state.lang, `<h1>${esc(T[state.lang].title)}</h1><div class="err">${esc(T[state.lang].usedUp)}</div><p class="note"><a style="color:#e8a756" href="/download/${esc(token)}">←</a></p>`, 429);
    const obj = await env.PRODUCTS.get(allowed.r2Key);
    if (!obj) {
      console.error('Product file missing in R2', allowed.r2Key);
      return page(state.lang, `<h1>${esc(T[state.lang].title)}</h1><div class="err">${esc(T[state.lang].noFiles)}</div>`, 503);
    }
    const safeName = allowed.fileName.replace(/[^\w.\- ]+/g, '_').slice(0, 150) || 'download';
    return new Response(obj.body, {
      headers: {
        'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
        'Content-Length': String(obj.size),
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    });
  }

  return new Response('Method not allowed', { status: 405 });
}
