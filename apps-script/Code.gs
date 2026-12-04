/**
 * Preset Store — email sender. Runs inside Google Apps Script as hello@taggerth.com.
 *
 * Every minute it asks the store (Cloudflare Worker) for emails waiting to be sent, sends them with
 * GmailApp (from hello@taggerth.com, or the alias in MAIL_FROM), and reports back. Every request is signed with a shared secret,
 * so nobody else can read or fake the email queue. No web app deployment is needed.
 *
 * One-time setup (guided by Claude):
 *   1. Project Settings → Script Properties: add
 *        WORKER_URL        = https://preset.taggerth.com      (or a temporary test URL)
 *        MAIL_HMAC_SECRET  = (the same long secret as the Worker's MAIL_HMAC_SECRET)
 *        MAIL_FROM         = store@taggerth.com   (optional; must be a "Send mail as" alias in Gmail)
 *   2. Run `testConnection` once (approve the permissions Google asks for).
 *   3. Run `installTrigger` once → pollOutbox then runs every minute.
 */

const MAX_PER_RUN = 10;

function pollOutbox() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // a previous run is still busy
  try {
    const quota = MailApp.getRemainingDailyQuota();
    if (quota < 1) {
      console.warn('Daily email quota used up; will try again later.');
      return;
    }
    const claimed = callStore_('/api/mail/claim', { limit: Math.min(MAX_PER_RUN, quota) });
    const jobs = (claimed.data && claimed.data.jobs) || [];
    if (jobs.length === 0) return;
    const from = String(PropertiesService.getScriptProperties().getProperty('MAIL_FROM') || '');

    const results = jobs.map(function (job) {
      try {
        // GmailApp (not MailApp): Gmail rejected MailApp messages from this new domain, while normal Gmail
        // sending is delivered. GmailApp also allows sending from an alias (Script Property MAIL_FROM).
        const options = { htmlBody: job.htmlBody, name: job.name, replyTo: job.replyTo };
        if (from) options.from = from;
        GmailApp.sendEmail(job.to, job.subject, job.body, options);
        return { id: job.id, status: 'sent' };
      } catch (e) {
        return { id: job.id, status: 'failed', error: String(e).slice(0, 900) };
      }
    });
    callStore_('/api/mail/ack', { results: results });
    console.log('Emails: ' + results.filter(function (r) { return r.status === 'sent'; }).length + ' sent, ' +
      results.filter(function (r) { return r.status === 'failed'; }).length + ' failed. Quota left: ' + MailApp.getRemainingDailyQuota());
  } finally {
    lock.releaseLock();
  }
}

/** Run once from the editor: checks WORKER_URL and MAIL_HMAC_SECRET. */
function testConnection() {
  const res = callStore_('/api/mail/ping', {});
  console.log('Connection OK: ' + JSON.stringify(res.data) + ' · emails left today: ' + MailApp.getRemainingDailyQuota());
}

/** Run once from the editor: makes pollOutbox run every minute. Safe to run again. */
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'pollOutbox') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('pollOutbox').timeBased().everyMinutes(1).create();
  console.log('Trigger installed: pollOutbox every minute.');
}

/** Signed POST to the store: headers X-Timestamp, X-Nonce, X-Signature = HMAC-SHA256(METHOD\nPATH\nTS\nNONCE\nBODY). */
function callStore_(path, payload) {
  const props = PropertiesService.getScriptProperties();
  const base = String(props.getProperty('WORKER_URL') || '').replace(/\/+$/, '');
  const secret = String(props.getProperty('MAIL_HMAC_SECRET') || '');
  if (!base || secret.length < 32) throw new Error('Set WORKER_URL and MAIL_HMAC_SECRET (32+ chars) in Script Properties.');

  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = Utilities.getUuid().replace(/-/g, '');
  const raw = Utilities.computeHmacSha256Signature(['POST', path, ts, nonce, body].join('\n'), secret, Utilities.Charset.UTF_8);
  const signature = raw.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');

  const res = UrlFetchApp.fetch(base + path, {
    method: 'post',
    contentType: 'application/json; charset=utf-8',
    payload: body,
    headers: { 'X-Timestamp': ts, 'X-Nonce': nonce, 'X-Signature': signature },
    muteHttpExceptions: true,
    followRedirects: false,
  });
  const code = res.getResponseCode();
  if (code !== 200) throw new Error(path + ' → HTTP ' + code + ': ' + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText());
}
