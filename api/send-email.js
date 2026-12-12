// Admin-only: sends one email through Resend and logs it on the lead's timeline.
const { setCors, db, requireAdmin, isEmail, sendMail, readJson } = require('./_lib');

module.exports = async (req, res) => {
  setCors(req, res, 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const admin = await requireAdmin(req);
    if (!admin) return res.status(401).json({ error: 'Not signed in as an admin.' });

    const d = await readJson(req);
    const list = v => (Array.isArray(v) ? v : String(v || '').split(/[;,]/)).map(s => String(s).trim()).filter(Boolean);
    const to = list(d.to), cc = list(d.cc);
    if (!to.length || !to.every(isEmail) || !cc.every(isEmail)) return res.status(400).json({ error: 'Check the email addresses.' });
    const subject = String(d.subject || '').trim().slice(0, 300);
    const text = String(d.body || '').trim();
    if (!subject || !text) return res.status(400).json({ error: 'A subject and a message are needed.' });

    const attachments = (Array.isArray(d.attachments) ? d.attachments : []).slice(0, 3).map(a => ({
      filename: String(a.filename || 'attachment.pdf').replace(/[^\w.\- ]/g, '_').slice(0, 120),
      content: String(a.content_base64 || '')
    })).filter(a => a.content);

    // Replies come back to a per-lead address (lead-<id>@REPLY_DOMAIN) so they land on the lead's timeline.
    const leadOk = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(d.lead_id || ''));
    const replyDomain = (process.env.REPLY_DOMAIN || '').trim();
    let replyTo;
    if (leadOk && replyDomain) {
      let code = String(d.lead_id).toLowerCase();               // long form works too, if the short ref is not set up yet
      try { const l = await db('leads?select=ref&id=eq.' + code); if (l && l[0] && l[0].ref) code = l[0].ref; } catch (e) { /* migration not run yet */ }
      replyTo = 'RAAD Vans <' + (d.kind === 'partner_request' ? 'partner' : 'lead') + '-' + code + '@' + replyDomain + '>';
    }
    const sent = await sendMail({ to, cc, subject, text, attachments, replyTo });

    if (d.lead_id) {
      await db('activities', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          lead_id: d.lead_id,
          type: d.kind === 'partner_request' ? 'partner_request' : 'email_out',
          subject,
          body: text,
          meta: { to, cc, by: admin, resend_id: sent && sent.id, attachments: attachments.map(a => a.filename), partner_id: d.partner_id || null }
        }
      });
    }
    return res.status(200).json({ ok: true, id: sent && sent.id });
  } catch (e) {
    console.error('send-email failed', e.message, e.detail);
    return res.status(502).json({ error: 'The email could not be sent. ' + (e.detail && e.detail.message ? e.detail.message : e.message) });
  }
};
