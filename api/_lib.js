// Shared helpers for the serverless functions. No dependencies: Node 18+ provides fetch.
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const ANON_KEY = process.env.SUPABASE_ANON_KEY || '';

function setCors(req, res, methods) {
  const allowed = (process.env.ALLOWED_ORIGINS || 'https://www.raadvans.com,https://raadvans.com')
    .split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.headers.origin;
  if (origin && allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

async function db(path, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(SUPABASE_URL + '/rest/v1/' + path, {
    method,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: 'Bearer ' + SERVICE_KEY,
      'Content-Type': 'application/json',
      Prefer: prefer || 'return=representation'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!r.ok) {
    const err = new Error('Database error ' + r.status);
    err.detail = data;
    throw err;
  }
  return data;
}

// Returns the admin's email if the bearer token belongs to a listed admin, otherwise null.
async function requireAdmin(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return null;
  const r = await fetch(SUPABASE_URL + '/auth/v1/user', {
    headers: { apikey: ANON_KEY, Authorization: 'Bearer ' + token }
  });
  if (!r.ok) return null;
  let user = null;
  try { user = await r.json(); } catch (e) {
    throw new Error('SUPABASE_URL looks wrong: it should be https://<project-ref>.supabase.co (no path)');
  }
  const email = String(user && user.email || '').toLowerCase();
  if (!email) return null;
  const rows = await db('admins?select=email&email=eq.' + encodeURIComponent(email));
  return rows && rows.length ? email : null;
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Plain text to simple HTML: paragraphs on blank lines, line breaks inside, links left as text.
function textToHtml(text) {
  const paras = String(text || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
  return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1b2433">' +
    paras.map(p => '<p style="margin:0 0 14px">' + esc(p).replace(/\n/g, '<br>') + '</p>').join('') + '</div>';
}

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
const isEmail = s => typeof s === 'string' && s.length <= 254 && EMAIL_RE.test(s.trim());

async function sendMail({ to, cc, bcc, subject, text, replyTo, attachments }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!key || !from) throw new Error('Email is not configured (RESEND_API_KEY / MAIL_FROM).');
  const payload = {
    from,
    to: Array.isArray(to) ? to : [to],
    subject,
    text,
    html: textToHtml(text)
  };
  if (cc && cc.length) payload.cc = cc;
  if (bcc && bcc.length) payload.bcc = bcc;
  const rt = replyTo || process.env.MAIL_REPLY_TO;
  if (rt) payload.reply_to = rt;
  if (attachments && attachments.length) payload.attachments = attachments;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error('Email provider refused the message');
    err.detail = data;
    throw err;
  }
  return data;
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body) { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  return {};
}

module.exports = { setCors, db, requireAdmin, esc, textToHtml, isEmail, sendMail, readJson };
