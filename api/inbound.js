// Receives Resend "email.received" webhooks, files each reply on the right lead's timeline
// (or in the Unmatched inbox), and forwards a copy to your normal mailbox.
const crypto = require('crypto');
const { db, sendMail } = require('./_lib');

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

async function rawBody(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  const chunks = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks).toString('utf8');
}

function verify(raw, headers, secret, now) {
  const id = headers['svix-id'], ts = headers['svix-timestamp'], sig = headers['svix-signature'];
  if (!id || !ts || !sig) return false;
  if (Math.abs((now || Date.now()) / 1000 - Number(ts)) > 300) return false;
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
  const expected = crypto.createHmac('sha256', key).update(id + '.' + ts + '.' + raw).digest();
  return String(sig).split(' ').some(part => {
    const b64 = part.split(',')[1];
    if (!b64) return false;
    const got = Buffer.from(b64, 'base64');
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  });
}

function htmlToText(h) {
  return String(h || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n').trim();
}

// Keep what the sender wrote; drop the quoted earlier messages below it.
function stripQuoted(text) {
  const t = String(text || '').replace(/\r\n/g, '\n');
  const cuts = [
    /\n?On [^\n]{0,200}\n?[^\n]{0,200}wrote:\s*(\n|$)/,
    /\n-{2,}\s*Original Message/i,
    /\n_{5,}/,
    /\nFrom:[^\n]*\n(Sent|Date):/,
    /\n>/,
    /\n(Sent from|Get Outlook for) [^\n]*$/i
  ].map(r => { const m = t.match(r); return m ? m.index : -1; }).filter(i => i >= 0);
  const cut = cuts.length ? Math.min.apply(null, cuts) : -1;
  const out = (cut >= 0 ? t.slice(0, cut) : t).trim();
  return out || t.trim();
}

function parseFrom(headerFrom, bare) {
  const h = String(headerFrom || '');
  const m = h.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return { email: String((m && m[2]) || bare || h).trim().toLowerCase(), name: (m && m[1] || '').trim() };
}

async function handle(event, deps) {
  const D = Object.assign({ db, sendMail, fetch: global.fetch, env: process.env }, deps || {});
  const d = event.data || {};
  const emailId = d.email_id;
  if (!emailId) return { status: 200, note: 'no email id' };

  // already processed? (webhooks can be delivered more than once)
  const seen = await D.db('inbox?select=id&email_id=eq.' + encodeURIComponent(emailId));
  if (seen && seen.length) return { status: 200, note: 'duplicate' };
  const seenAct = await D.db('activities?select=id&meta->>email_id=eq.' + encodeURIComponent(emailId));
  if (seenAct && seenAct.length) return { status: 200, note: 'duplicate' };

  const r = await D.fetch('https://api.resend.com/emails/receiving/' + encodeURIComponent(emailId), {
    headers: { Authorization: 'Bearer ' + D.env.RESEND_API_KEY, Accept: 'application/json' }
  });
  const mail = await r.json().catch(() => null);
  if (!r.ok || !mail) { const e = new Error('Could not fetch the received email (' + r.status + ')'); throw e; }

  const from = parseFrom(mail.headers && (mail.headers.from || mail.headers.From), d.from || mail.from);
  const subject = String(d.subject || mail.subject || '(no subject)').slice(0, 300);
  const fullText = (mail.text && String(mail.text).trim()) ? String(mail.text) : htmlToText(mail.html);
  const body = stripQuoted(fullText).slice(0, 20000);
  const files = (mail.attachments || d.attachments || []).map(a => a.filename).filter(Boolean);

  // which lead? 1) the per-lead reply address  2) same sender email as a known lead
  const addrs = [].concat(d.to || [], d.cc || [], d.received_for || [], mail.to || []).join(' ').toLowerCase();
  let leadId = null;
  const kindM = addrs.match(/\b(lead|partner)-[0-9a-f-]{6,36}@/);
  let channel = kindM && kindM[1] === 'partner' ? 'partner' : 'customer';
  const m = addrs.match(new RegExp('(?:lead|partner)-(' + UUID + ')@'));      // older long form
  if (m) {
    const l = await D.db('leads?select=id&id=eq.' + m[1]);
    if (l && l.length) leadId = l[0].id;
  }
  const sm = !leadId && addrs.match(/(?:lead|partner)-([0-9a-f]{6})@/);       // short reference
  if (sm) {
    const l = await D.db('leads?select=id&ref=eq.' + sm[1]);
    if (l && l.length) leadId = l[0].id;
  }
  if (!leadId && from.email) {
    const l = await D.db('leads?select=id&email=ilike.' + encodeURIComponent(from.email.replace(/([\\_%])/g, '\\$1')) + '&order=updated_at.desc&limit=1');
    if (l && l.length) leadId = l[0].id;
  }

  // is the sender one of your partners? (covers partners who reply from another address on the thread)
  let partnerId = null;
  if (from.email) {
    const pr = await D.db('partners?select=id&email=ilike.' + encodeURIComponent(from.email.replace(/([\\_%])/g, '\\$1')) + '&limit=1');
    if (pr && pr.length) { partnerId = pr[0].id; channel = 'partner'; }
  }

  const adminUrl = (D.env.ADMIN_URL || '').replace(/\/$/, '');
  let forwardSubject, link = '';
  if (leadId) {
    await D.db('activities', { method: 'POST', prefer: 'return=minimal', body: {
      lead_id: leadId, type: 'email_in', subject, body,
      meta: { channel, partner_id: partnerId, from: from.email, from_name: from.name, email_id: emailId, message_id: d.message_id || null, attachments: files, full_text: fullText.length > body.length ? fullText.slice(0, 20000) : undefined }
    } });
    await D.db('leads?id=eq.' + leadId, { method: 'PATCH', prefer: 'return=minimal', body: { unread: true, last_inbound_at: new Date().toISOString() } });
    forwardSubject = (channel === 'partner' ? 'Partner reply: ' : 'Reply on lead: ') + subject;
    link = adminUrl ? adminUrl + '/#/lead/' + leadId : '';
  } else {
    await D.db('inbox', { method: 'POST', prefer: 'return=minimal', body: {
      email_id: emailId, from_email: from.email, from_name: from.name, to_addr: [].concat(d.to || []).join(', '), subject, body
    } });
    forwardSubject = 'Unmatched email: ' + subject;
    link = adminUrl ? adminUrl + '/#/unmatched' : '';
  }

  // copy to the normal mailbox so nothing is ever missed (never fails the webhook)
  const copyTo = D.env.MAIL_REPLY_TO;
  const replyDomain = (D.env.REPLY_DOMAIN || '').toLowerCase();
  if (copyTo && !(replyDomain && copyTo.toLowerCase().endsWith('@' + replyDomain))) {
    try {
      await D.sendMail({
        to: copyTo, subject: forwardSubject, replyTo: from.email || undefined,
        text: 'From: ' + (from.name ? from.name + ' ' : '') + '<' + from.email + '>\n' + (link ? 'Open in the panel: ' + link + '\n' : '') + (files.length ? 'Attachments (not stored in the panel): ' + files.join(', ') + '\n' : '') + '\n' + body
      });
    } catch (e) { console.error('inbound: forward copy failed', e.message); }
  }
  return { status: 200, note: leadId ? 'filed on lead' : 'unmatched' };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) { console.error('inbound: RESEND_WEBHOOK_SECRET not set'); return res.status(500).json({ error: 'Not configured' }); }
  try {
    const raw = await rawBody(req);
    if (!verify(raw, req.headers, secret)) return res.status(401).json({ error: 'Bad signature' });
    const event = JSON.parse(raw);
    if (event.type !== 'email.received') return res.status(200).json({ ok: true, ignored: event.type });
    const out = await handle(event);
    return res.status(out.status).json({ ok: true, note: out.note });
  } catch (e) {
    console.error('inbound failed', e.message, e.detail);
    return res.status(500).json({ error: 'Failed' }); // Resend will retry
  }
};
module.exports.config = { api: { bodyParser: false } };
module.exports._test = { verify, stripQuoted, htmlToText, parseFrom, handle };
