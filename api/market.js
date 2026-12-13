// Receives the market snapshot from the price watch (GitHub Actions) and stores it for Cockpit.
// Protected by a shared secret (MARKET_TOKEN), not by a login.
const crypto = require('crypto');
const { db } = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.statusCode = 405; return res.end('POST only'); }
  const expected = process.env.MARKET_TOKEN || '';
  const h = req.headers.authorization || '';
  const given = h.startsWith('Bearer ') ? h.slice(7) : '';
  const a = Buffer.from(given), b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.statusCode = 401; return res.end('Unauthorised');
  }
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || !Array.isArray(data.own) || !Array.isArray(data.specs)) { res.statusCode = 400; return res.end('Bad payload'); }
    await db('market?on_conflict=id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
      body: { id: 1, updated_at: new Date().toISOString(), data } });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, own: data.own.length, specs: data.specs.length }));
  } catch (e) {
    console.error('market ingest failed', e.message, e.detail);
    res.statusCode = 500; res.end('Failed: ' + e.message);
  }
};
module.exports.config = { api: { bodyParser: false } };
