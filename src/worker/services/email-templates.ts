// Customer emails, rendered by the Worker (Apps Script just sends what it receives).
// Each email has an HTML version and a plain-text version, in the customer's language
// with a short line in the other language.
import { formatMmk } from '../../shared/pricing';
import { REJECT_REASONS } from './decisions';
import type { RejectReason } from './decisions';

export interface EmailOrder {
  publicNo: string;
  customerName: string;
  lang: 'en' | 'my';
  totalMmk: number;
  items: { name: string; priceMmk: number }[];
  statusUrl: string;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const STORE = 'Preset Store';
const SUPPORT = 'hello@taggerth.com';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function yangon(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Yangon', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function layout(lang: 'en' | 'my', inner: string): string {
  const font = lang === 'my' ? "'Noto Sans Myanmar','Myanmar Text',Arial,sans-serif" : 'Arial,Helvetica,sans-serif';
  return `<!doctype html><html lang="${lang}"><body style="margin:0;padding:0;background:#f4f1ec">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ec"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#0d0c0b;padding:20px 28px;color:#e8a756;font:600 13px Arial,sans-serif;letter-spacing:3px">PRESET STORE</td></tr>
<tr><td style="padding:28px;color:#1b1917;font-family:${font};font-size:15px;line-height:${lang === 'my' ? 1.9 : 1.6}">${inner}</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #eee;color:#8a8178;font:12px/1.6 Arial,sans-serif">${STORE} · <a href="mailto:${SUPPORT}" style="color:#8a8178">${SUPPORT}</a></td></tr>
</table></td></tr></table></body></html>`;
}

function itemsHtml(o: EmailOrder): string {
  const rows = o.items
    .map((i) => `<tr><td style="padding:6px 0">${esc(i.name)}</td><td align="right" style="padding:6px 0;white-space:nowrap">${formatMmk(i.priceMmk)}</td></tr>`)
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">${rows}
<tr><td style="padding:8px 0;font-weight:bold">Total</td><td align="right" style="padding:8px 0;font-weight:bold">${formatMmk(o.totalMmk)}</td></tr></table>`;
}

const itemsText = (o: EmailOrder) => `${o.items.map((i) => `- ${i.name}: ${formatMmk(i.priceMmk)}`).join('\n')}\nTotal: ${formatMmk(o.totalMmk)}`;

function button(href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${esc(href)}" style="display:inline-block;background:#0d0c0b;color:#ffffff;text-decoration:none;padding:13px 24px;border-radius:999px;font:bold 15px Arial,sans-serif">${esc(label)}</a></p>`;
}

export function orderReceivedEmail(o: EmailOrder): RenderedEmail {
  const my = o.lang === 'my';
  const subject = my ? `မှာယူမှု ${o.publicNo} လက်ခံရရှိပါပြီ` : `We received your order ${o.publicNo}`;
  const intro = my
    ? `${esc(o.customerName)} ရေ၊ မှာယူမှု <b>${esc(o.publicNo)}</b> ကို လက်ခံရရှိပါပြီ။ KBZPay အကောင့်တွင် ငွေဝင်မဝင် လူကိုယ်တိုင် စစ်ဆေးပြီး (များသောအားဖြင့် နာရီအနည်းငယ်အတွင်း) ဒေါင်းလုဒ်လင့်ခ်ကို ဤအီးမေးလ်လိပ်စာသို့ ပို့ပေးပါမည်။`
    : `Hi ${esc(o.customerName)}, we've received order <b>${esc(o.publicNo)}</b>. We'll check the payment in our KBZPay account (usually within a few hours) and then email your download link to this address.`;
  const other = my ? 'We received your order and will email your download link after checking the payment.' : 'မှာယူမှုကို လက်ခံရရှိပါပြီ။ ငွေပေးချေမှု စစ်ဆေးပြီးနောက် ဒေါင်းလုဒ်လင့်ခ် ပို့ပေးပါမည်။';
  const html = layout(o.lang, `<p>${intro}</p>${itemsHtml(o)}${button(o.statusUrl, my ? 'မှာယူမှု အခြေအနေ ကြည့်ရန်' : 'Check order status')}<p style="color:#8a8178;font-size:13px">${esc(other)}</p>`);
  const text = `${subject}\n\n${intro.replace(/<[^>]+>/g, '')}\n\n${itemsText(o)}\n\n${my ? 'အခြေအနေ' : 'Status'}: ${o.statusUrl}\n\n${other}\n\n${STORE} · ${SUPPORT}`;
  return { subject, html, text };
}

export function orderApprovedEmail(o: EmailOrder, downloadUrl: string, expiresAt: string, maxPerFile: number): RenderedEmail {
  const my = o.lang === 'my';
  const until = yangon(expiresAt);
  const subject = my ? `ဒေါင်းလုဒ်ဆွဲနိုင်ပါပြီ — ${o.publicNo}` : `Your download is ready — ${o.publicNo}`;
  const intro = my
    ? `${esc(o.customerName)} ရေ၊ ငွေပေးချေမှုကို အတည်ပြုပြီးပါပြီ။ ကျေးဇူးတင်ပါသည်! အောက်ပါခလုတ်ကို နှိပ်ပြီး ဖိုင်များကို ဒေါင်းလုဒ်ဆွဲပါ။`
    : `Hi ${esc(o.customerName)}, your payment is confirmed — thank you! Use the button below to download your files.`;
  const rules = my
    ? `လင့်ခ်ကို <b>${esc(until)}</b> (ရန်ကုန်စံတော်ချိန်) အထိ သုံးနိုင်ပြီး ဖိုင်တစ်ခုကို ${maxPerFile} ကြိမ်အထိ ဒေါင်းလုဒ်ဆွဲနိုင်သည်။ ဤလင့်ခ်ကို ကိုယ်ပိုင်အဖြစ် ထားပါ၊ မမျှဝေပါနှင့်။`
    : `The link works until <b>${esc(until)}</b> (Yangon time) and each file can be downloaded ${maxPerFile} times. Please keep this link to yourself.`;
  const other = my ? 'Your payment is confirmed. Click the button above to download.' : 'ငွေပေးချေမှု အတည်ပြုပြီးပါပြီ။ အထက်ပါခလုတ်ဖြင့် ဒေါင်းလုဒ်ဆွဲပါ။';
  const html = layout(
    o.lang,
    `<p>${intro}</p>${button(downloadUrl, my ? 'ဖိုင်များ ဒေါင်းလုဒ်ဆွဲရန်' : 'Download your files')}<p style="font-size:13px;color:#5c554e">${rules}</p>${itemsHtml(o)}<p style="color:#8a8178;font-size:13px">${esc(other)}</p>`,
  );
  const text = `${subject}\n\n${intro}\n\n${my ? 'ဒေါင်းလုဒ်' : 'Download'}: ${downloadUrl}\n\n${rules.replace(/<[^>]+>/g, '')}\n\n${itemsText(o)}\n\n${other}\n\n${STORE} · ${SUPPORT}`;
  return { subject, html, text };
}

export function orderRejectedEmail(o: EmailOrder, reason: RejectReason | null): RenderedEmail {
  const my = o.lang === 'my';
  const r = reason ? REJECT_REASONS[reason] : null;
  const subject = my ? `မှာယူမှု ${o.publicNo} — ငွေပေးချေမှု အတည်မပြုနိုင်ပါ` : `Order ${o.publicNo} — we couldn't confirm your payment`;
  const intro = my
    ? `${esc(o.customerName)} ရေ၊ မှာယူမှု <b>${esc(o.publicNo)}</b> အတွက် ငွေပေးချေမှုကို အတည်မပြုနိုင်ပါ။`
    : `Hi ${esc(o.customerName)}, we couldn't confirm the payment for order <b>${esc(o.publicNo)}</b>.`;
  const reasonLine = r ? (my ? `အကြောင်းရင်း: ${r.my}` : `Reason: ${r.en}`) : '';
  const next = my
    ? `ငွေလွှဲပြီးသားဖြစ်ပါက KBZPay ပြေစာ screenshot နှင့် Transaction ID ကို ${SUPPORT} သို့ ပို့ပေးပါ (ဤအီးမေးလ်ကို reply လုပ်နိုင်ပါသည်)။ စစ်ဆေးပြီး ဖြေရှင်းပေးပါမည်။`
    : `If you did pay, please reply to this email (or write to ${SUPPORT}) with your KBZPay receipt screenshot and transaction ID, and we'll sort it out.`;
  const html = layout(o.lang, `<p>${intro}</p>${reasonLine ? `<p style="background:#fbeee9;border-radius:10px;padding:12px 14px">${esc(reasonLine)}</p>` : ''}<p>${esc(next)}</p>${itemsHtml(o)}`);
  const text = `${subject}\n\n${intro.replace(/<[^>]+>/g, '')}\n${reasonLine}\n\n${next}\n\n${itemsText(o)}\n\n${STORE} · ${SUPPORT}`;
  return { subject, html, text };
}
