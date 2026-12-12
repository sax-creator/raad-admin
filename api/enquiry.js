// Public endpoint: the website's enquiry form posts here. Saves the lead and alerts you by email.
const { setCors, db, esc, isEmail, sendMail, readJson } = require('./_lib');

const cut = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

// The existing form sends labels as keys ("Name", "Email", "Vehicle", "Interested in finance"...).
// Look keys up case-insensitively so either that or tidy keys work.
function pick(d, names) {
  const map = {};
  Object.keys(d).forEach(k => { map[k.toLowerCase().trim()] = d[k]; });
  for (const n of names) { if (map[n] != null && String(map[n]).trim() !== '') return map[n]; }
  return '';
}

module.exports = async (req, res) => {
  setCors(req, res, 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const d = await readJson(req);
    // Honeypot: bots fill the hidden field. Pretend success and drop it.
    if (d._gotcha) return res.status(200).json({ ok: true });

    const email = cut(pick(d, ['email', 'your email']), 254).toLowerCase();
    if (!isEmail(email)) return res.status(400).json({ error: 'A valid email address is needed.' });

    const lead = {
      source: 'website',
      name: cut(pick(d, ['name', 'your name', 'full name']), 200),
      company: cut(pick(d, ['company']), 200),
      email,
      phone: cut(pick(d, ['phone', 'telephone', 'mobile']), 60),
      vehicle_interest: cut(pick(d, ['vehicle', 'van', 'vehicle interested in']), 300),
      message: cut(pick(d, ['message', 'details', 'notes']), 5000),
      wants_finance: /^(yes|true|on|1)$/i.test(String(pick(d, ['interested in finance', 'finance']))),
      raw: d
    };

    // Basic flood control: at most 5 enquiries from one address per hour.
    const since = new Date(Date.now() - 3600 * 1000).toISOString();
    const recent = await db('leads?select=id&email=eq.' + encodeURIComponent(email) + '&created_at=gte.' + encodeURIComponent(since));
    if (recent && recent.length >= 5) return res.status(429).json({ error: 'Too many enquiries. Please call us instead.' });

    const rows = await db('leads', { method: 'POST', body: lead });
    const saved = rows[0];
    await db('activities', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { lead_id: saved.id, type: 'enquiry', subject: 'Website enquiry', body: lead.message || null, meta: { vehicle: lead.vehicle_interest, finance: lead.wants_finance } }
    });

    // Best effort alert: never fail the visitor's request because of email trouble.
    const notify = process.env.NOTIFY_EMAIL;
    if (notify) {
      const lines = [
        'New website enquiry',
        '',
        'Name: ' + (lead.name || '-'),
        'Company: ' + (lead.company || '-'),
        'Email: ' + lead.email,
        'Phone: ' + (lead.phone || '-'),
        'Vehicle: ' + (lead.vehicle_interest || '-'),
        'Interested in finance: ' + (lead.wants_finance ? 'Yes' : 'No'),
        '',
        lead.message || '(no message)'
      ];
      if (process.env.ADMIN_URL) lines.push('', 'Open in the panel: ' + process.env.ADMIN_URL.replace(/\/$/, '') + '/#/lead/' + saved.id);
      try {
        await sendMail({ to: notify, subject: 'New enquiry: ' + (lead.vehicle_interest || lead.name || lead.email), text: lines.join('\n'), replyTo: lead.email });
      } catch (e) { console.error('alert email failed', e.message, e.detail); }
    }

    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('enquiry failed', e.message, e.detail);
    return res.status(500).json({ error: 'Something went wrong. Please call or email us instead.' });
  }
};
