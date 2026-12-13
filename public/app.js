(function () {
'use strict';
const cfg = window.RAAD_CONFIG || {};
const app = document.getElementById('app');
if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
  app.innerHTML = '<div class="login"><h1>Set-up needed</h1><p>Add your Supabase project URL and anon key to <code>public/config.js</code>, then reload.</p></div>';
  return;
}
const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);

/* ---------- helpers ---------- */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmtDate = d => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const fmtDT = d => d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const gbp = n => (n == null || n === '') ? '' : '£' + Number(n).toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const num = v => { const n = parseFloat(String(v).replace(/[£,\s]/g, '')); return isNaN(n) ? null : n; };
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

const STAGES = [['enquiry', 'Enquiry'], ['sourcing', 'Sourcing'], ['quoted', 'Quoted'], ['negotiating', 'Negotiating'], ['finance', 'Finance'], ['ordered', 'Ordered'], ['in_transit', 'In transit'], ['handover', 'Handover']];
const stageName = k => (STAGES.find(s => s[0] === k) || [k, k])[1];

let settings = {}, me = '';
let toastTimer;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, bad ? 6000 : 2600);
}
function fail(e, what) {
  console.error(what || 'error', e);
  toast((what ? what + ': ' : '') + (e && e.message ? e.message : 'something went wrong'), true);
}
function fill(tpl, ctx) {
  return String(tpl || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k) => ctx[k] != null && ctx[k] !== '' ? ctx[k] : '');
}
function leadCtx(lead, extra) {
  const first = (lead.name || '').trim().split(/\s+/)[0] || 'there';
  return Object.assign({
    customer_name: lead.name || '', first_name: first, company: lead.company || '',
    vehicle: lead.vehicle_interest || 'the vehicle', email: lead.email || '', phone: lead.phone || '',
    my_name: settings.my_name || ''
  }, extra || {});
}
async function api(path, body) {
  const { data } = await sb.auth.getSession();
  const token = data.session && data.session.access_token;
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('Request failed (' + r.status + ')'));
  return j;
}
async function busy(btn, fn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Working…';
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; }
}

/* ---------- modal ---------- */
const dlg = $('#modal');
$('#modalForm').addEventListener('submit', e => e.preventDefault());
dlg.addEventListener('click', e => { if (e.target.closest('[data-close]')) { e.preventDefault(); dlg.close(); } });
function openModal(title, html, bind) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = html;
  if (!dlg.open) dlg.showModal();
  if (bind) bind($('#modalBody'));
}
const closeModal = () => { if (dlg.open) dlg.close(); };

/* ---------- auth ---------- */
function showLogin(msg) {
  app.innerHTML = '<div class="login"><h1>RAAD Cockpit</h1><form id="lf"><div class="field"><label>Email</label><input type="email" name="email" autocomplete="username" required></div><div class="field"><label>Password</label><input type="password" name="password" autocomplete="current-password" required></div><div class="err" id="lerr">' + esc(msg || '') + '</div><button class="btn pri" type="submit">Sign in</button></form></div>';
  $('#lf').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target; const btn = $('button', f);
    btn.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
    btn.disabled = false;
    if (error) { $('#lerr').textContent = error.message; return; }
    boot();
  });
}

async function boot() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return showLogin();
  me = data.session.user.email;
  const adm = await sb.from('admins').select('email');
  if (adm.error || !adm.data || !adm.data.length) {
    await sb.auth.signOut();
    return showLogin('This login is not authorised for Cockpit.');
  }
  const st = await sb.from('settings').select('key,value');
  settings = {};
  (st.data || []).forEach(r => { settings[r.key] = r.value; });
  renderShell();
  route();
}

/* ---------- shell and router ---------- */
const NAV = [['', 'Dashboard'], ['active', 'Pipeline'], ['leads', 'All leads'], ['unmatched', 'Unmatched'], ['market', 'Market'], ['partners', 'Partners'], ['templates', 'Templates'], ['settings', 'Settings']];
const ICON = {
  home: '<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z"/></svg>',
  pipe: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="13" rx="1.5"/></svg>',
  leads: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 6.5a3 3 0 010 5.5M18.5 20c-.2-2.2-1.1-3.7-2.6-4.6"/></svg>',
  partners: '<svg viewBox="0 0 24 24"><path d="M3 17V8l9-4 9 4v9l-9 4z"/><path d="M3 8l9 4 9-4M12 12v9"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>'
};
const TABS = [['', 'Home', 'home'], ['active', 'Pipeline', 'pipe'], ['leads', 'Leads', 'leads'], ['partners', 'Partners', 'partners']];
function renderShell() {
  app.innerHTML = '<div class="shell"><aside class="side"><div class="brand">Cockpit<span>.</span></div>' +
    NAV.map(n => '<a href="#/' + n[0] + '" data-nav="' + n[0] + '">' + n[1] + (n[0] === 'active' ? ' <span class="badge" id="navActive" hidden></span>' : '') + (n[0] === 'unmatched' ? ' <span class="badge" id="navUnm" hidden></span>' : '') + '</a>').join('') +
    '<div class="foot">' + esc(me) + '<br><button class="btn ghost sm" id="signout" type="button" style="color:#fff;border-color:#4d6082">Sign out</button></div></aside><main id="view"></main></div>' +
    '<nav class="tabbar">' + TABS.map(t => '<a href="#/' + t[0] + '" data-tab="' + t[0] + '">' + ICON[t[2]] + '<span>' + t[1] + '</span>' + (t[0] === 'active' ? '<i class="tdot" id="tabActive" hidden></i>' : '') + '</a>').join('') +
    '<button type="button" id="moreBtn" data-tab="more">' + ICON.more + '<span>More</span><i class="tdot" id="tabMore" hidden></i></button></nav>' +
    '<div class="moresheet" id="more" hidden><div class="mback" data-more-close></div><div class="mpanel"><a href="#/unmatched">Unmatched emails <span class="badge" id="moreUnm" hidden></span></a><a href="#/market">Market prices</a><a href="#/templates">Templates</a><a href="#/settings">Settings</a><div class="mme">' + esc(me) + '</div><button class="btn ghost" id="signout2" type="button">Sign out</button></div></div>';
  const out = async () => { await sb.auth.signOut(); showLogin(); };
  $('#signout').addEventListener('click', out); $('#signout2').addEventListener('click', out);
  const more = $('#more');
  $('#moreBtn').addEventListener('click', () => { more.hidden = !more.hidden; });
  more.addEventListener('click', e => { if (e.target.closest('[data-more-close]') || e.target.closest('a')) more.hidden = true; });
}
async function refreshNavCount() {
  const el = $('#navActive'); if (!el) return;
  const r = await sb.from('leads').select('id', { count: 'exact', head: true }).in('status', ['new', 'active']);
  if (r.count) { el.textContent = r.count; el.hidden = false; } else el.hidden = true;
  const ta = $('#tabActive'); if (ta) ta.hidden = !r.count;
  const u = $('#navUnm');
  if (u) {
    const x = await sb.from('inbox').select('id', { count: 'exact', head: true }).eq('handled', false);
    if (x.count) { u.textContent = x.count; u.hidden = false; } else u.hidden = true;
    const mu = $('#moreUnm'), tm = $('#tabMore'); if (mu) { mu.textContent = x.count || ''; mu.hidden = !x.count; } if (tm) tm.hidden = !x.count;
  }
}
async function route() {
  if (!$('#view')) return;
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const key = parts[0] || '';
  const navKey = key === 'lead' ? 'active' : key;
  $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === navKey));
  $$('[data-tab]').forEach(a => a.classList.toggle('on', a.dataset.tab === navKey || (a.dataset.tab === 'more' && ['unmatched', 'market', 'templates', 'settings'].includes(navKey))));
  window.scrollTo(0, 0);
  const v = $('#view'); v.innerHTML = '<p class="muted">Loading…</p>';
  refreshNavCount();
  try {
    if (key === '') await viewDashboard(v);
    else if (key === 'active') await viewActive(v);
    else if (key === 'leads') await viewLeads(v);
    else if (key === 'lead') await viewLead(v, parts[1]);
    else if (key === 'unmatched') await viewUnmatched(v);
    else if (key === 'market') await viewMarket(v);
    else if (key === 'partners') await viewPartners(v);
    else if (key === 'templates') await viewTemplates(v);
    else if (key === 'settings') await viewSettings(v);
    else v.innerHTML = '<p>Page not found.</p>';
  } catch (e) { v.innerHTML = '<p class="err">Could not load this page: ' + esc(e.message) + '</p>'; console.error(e); }
  stackTables(v);
}
function stackTables(root) {
  $$('table', root).forEach(t => {
    if (t.classList.contains('lines')) return;
    const heads = $$('thead th', t).map(h => h.textContent.trim());
    if (!heads.length) return;
    t.classList.add('stack');
    $$('tbody tr', t).forEach(tr => $$('td', tr).forEach((td, i) => { if (heads[i]) td.setAttribute('data-label', heads[i]); }));
    const w = t.closest('.tablewrap'); if (w) w.classList.add('st');
  });
}
window.addEventListener('hashchange', route);

/* ---------- small renderers ---------- */
const pill = l => '<span class="pill ' + esc(l.status) + '">' + esc(l.status === 'active' ? stageName(l.stage) : l.status) + '</span>' + (l.unread ? ' <span class="pill reply">reply</span>' : '');
const who = l => esc(l.name || l.email || 'Unknown') + (l.company ? '<br><span class="muted small">' + esc(l.company) + '</span>' : '');
const isDue = l => l.next_action_date && l.next_action_date <= today() && (l.status === 'new' || l.status === 'active');

function leadTable(rows) {
  if (!rows.length) return '<div class="empty">Nothing here yet.</div>';
  return '<div class="tablewrap"><table><thead><tr><th>Received</th><th>Lead</th><th>Vehicle</th><th>Status</th><th>Value</th><th>Next action</th></tr></thead><tbody>' +
    rows.map(l => '<tr class="link" data-href="#/lead/' + l.id + '"><td>' + fmtDate(l.created_at) + '</td><td>' + who(l) + '</td><td>' + esc(l.vehicle_interest) + '</td><td>' + pill(l) + (l.status === 'lost' && l.closed_reason ? '<br><span class="muted small">' + esc(l.closed_reason) + '</span>' : '') + '</td><td>' + gbp(l.value) + '</td><td' + (isDue(l) ? ' class="err"' : '') + '>' + esc(l.next_action || '') + (l.next_action_date ? '<br><span class="small">' + fmtDate(l.next_action_date) + '</span>' : '') + '</td></tr>').join('') +
    '</tbody></table></div>';
}
function bindRows(root) { $$('tr[data-href]', root).forEach(tr => tr.addEventListener('click', () => { location.hash = tr.dataset.href; })); }

/* ---------- dashboard ---------- */
async function viewDashboard(v) {
  const r = await sb.from('leads').select('id,created_at,name,company,email,vehicle_interest,status,stage,value,closed_at,closed_reason,next_action,next_action_date,unread').order('created_at', { ascending: false });
  if (r.error) throw r.error;
  const L = r.data;
  const by = s => L.filter(l => l.status === s);
  const won = by('won'), lost = by('lost'), act = by('active'), nw = by('new');
  const since = Date.now() - 30 * 864e5;
  const won30 = won.filter(l => l.closed_at && new Date(l.closed_at) > since);
  const rate = won.length + lost.length ? Math.round(100 * won.length / (won.length + lost.length)) + '%' : '–';
  const pipeline = act.reduce((s, l) => s + (Number(l.value) || 0), 0);
  const due = L.filter(isDue);
  const reasons = {};
  lost.forEach(l => { const k = l.closed_reason || 'No reason given'; reasons[k] = (reasons[k] || 0) + 1; });
  v.innerHTML = '<div class="top"><h1>Dashboard</h1></div>' +
    '<div class="grid4"><div class="stat"><b>' + nw.length + '</b><span>New, not picked up</span></div><div class="stat"><b>' + act.length + '</b><span>In pipeline</span></div><div class="stat"><b>' + gbp(pipeline) + '</b><span>Pipeline value (ex VAT)</span></div><div class="stat"><b>' + won30.length + '</b><span>Won in last 30 days</span></div><div class="stat"><b>' + rate + '</b><span>Win rate (' + won.length + ' won, ' + lost.length + ' lost)</span></div></div>' +
    (L.filter(l => l.unread).length ? '<div class="card"><h2>New replies</h2>' + leadTable(L.filter(l => l.unread)) + '</div>' : '') +
    (due.length ? '<div class="card"><h2>Needs action</h2>' + leadTable(due) + '</div>' : '') +
    '<div class="card"><h2>New leads</h2>' + leadTable(nw) + '</div>' +
    '<div class="card"><h2>Recently in pipeline</h2>' + leadTable(act.slice(0, 8)) + '</div><div class="card" style="max-width:520px"><h2>Why we lose</h2>' +
    (lost.length ? '<table><tbody>' + Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(e => '<tr><td>' + esc(e[0]) + '</td><td>' + e[1] + '</td></tr>').join('') + '</tbody></table>' : '<div class="empty">No lost leads yet.</div>') + '</div>';
  bindRows(v);
}

/* ---------- all leads ---------- */
async function viewLeads(v) {
  const r = await sb.from('leads').select('id,created_at,name,company,email,phone,vehicle_interest,status,stage,value,closed_reason,next_action,next_action_date,unread').order('created_at', { ascending: false });
  if (r.error) throw r.error;
  const L = r.data;
  v.innerHTML = '<div class="top"><h1>All leads <span class="muted small" id="cnt"></span></h1><button class="btn pri" id="addLead" type="button">Add lead</button></div>' +
    '<div class="row" style="margin-bottom:14px"><input id="q" placeholder="Search name, company, email, vehicle…"><select id="sf"><option value="">All statuses</option><option value="new">New</option><option value="active">In pipeline</option><option value="won">Won</option><option value="lost">Lost</option></select></div><div id="tbl"></div>';
  const draw = () => {
    const q = $('#q').value.toLowerCase().trim(), s = $('#sf').value;
    const rows = L.filter(l => (!s || l.status === s) && (!q || [l.name, l.company, l.email, l.phone, l.vehicle_interest].join(' ').toLowerCase().includes(q)));
    $('#cnt').textContent = '(' + rows.length + ')';
    $('#tbl').innerHTML = leadTable(rows); bindRows($('#tbl'));
  };
  $('#q').addEventListener('input', draw); $('#sf').addEventListener('change', draw); draw();
  $('#addLead').addEventListener('click', () => addLeadModal());
}
function addLeadModal() {
  openModal('Add a lead', leadForm({ source: 'manual' }) + '<div class="mfoot"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn pri" type="button" id="saveNew">Add lead</button></div>', root => {
    $('#saveNew', root).addEventListener('click', async e => {
      const d = readLeadForm(root);
      if (!d.name && !d.email) return toast('Add a name or an email.', true);
      try {
        await busy(e.target, async () => {
          const r = await sb.from('leads').insert(Object.assign({ source: 'manual' }, d)).select().single();
          if (r.error) throw r.error;
          await sb.from('activities').insert({ lead_id: r.data.id, type: 'note', subject: 'Lead added manually' });
          closeModal(); location.hash = '#/lead/' + r.data.id;
        });
      } catch (err) { fail(err, 'Could not add lead'); }
    });
  });
}
function leadForm(l) {
  return '<div class="row"><div class="field"><label>Name</label><input name="name" value="' + esc(l.name) + '"></div><div class="field"><label>Company</label><input name="company" value="' + esc(l.company) + '"></div></div>' +
    '<div class="row"><div class="field"><label>Email</label><input name="email" type="email" value="' + esc(l.email) + '"></div><div class="field"><label>Phone</label><input name="phone" value="' + esc(l.phone) + '"></div></div>' +
    '<div class="field"><label>Vehicle interested in</label><input name="vehicle_interest" value="' + esc(l.vehicle_interest) + '"></div>' +
    '<div class="row"><div class="field"><label>Expected value ex VAT (£)</label><input name="value" inputmode="decimal" value="' + esc(l.value == null ? '' : l.value) + '"></div><div class="field"><label>Next action</label><input name="next_action" value="' + esc(l.next_action) + '"></div><div class="field"><label>Next action date</label><input name="next_action_date" type="date" value="' + esc(l.next_action_date || '') + '"></div></div>' +
    '<div class="field"><label>Original message / notes</label><textarea name="message">' + esc(l.message) + '</textarea></div>' +
    '<div class="field"><label><input type="checkbox" name="wants_finance" style="width:auto" ' + (l.wants_finance ? 'checked' : '') + '> Interested in finance</label></div>';
}
function readLeadForm(root) {
  const g = n => (root.querySelector('[name="' + n + '"]') || {}).value;
  return {
    name: (g('name') || '').trim() || null, company: (g('company') || '').trim() || null,
    email: (g('email') || '').trim().toLowerCase() || null, phone: (g('phone') || '').trim() || null,
    vehicle_interest: (g('vehicle_interest') || '').trim() || null, value: num(g('value') || ''),
    next_action: (g('next_action') || '').trim() || null, next_action_date: g('next_action_date') || null,
    message: (g('message') || '').trim() || null, wants_finance: !!root.querySelector('[name="wants_finance"]').checked
  };
}

/* ---------- pipeline board ---------- */
const STAGE_COL = { new: '#ee6c4d', enquiry: '#8f9bb3', sourcing: '#6f8fd8', quoted: '#8a6fd8', negotiating: '#d88a3f', finance: '#2f9aa8', ordered: '#4aa36a', in_transit: '#3d7f9c', handover: '#1f8a4c' };
const ageDays = d => Math.max(0, Math.floor((Date.now() - new Date(d)) / 864e5));
const initials = l => String(l.name || l.company || l.email || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();

async function viewActive(v) {
  const r = await sb.from('leads').select('id,created_at,updated_at,name,company,email,vehicle_interest,status,stage,value,wants_finance,next_action,next_action_date,unread').in('status', ['new', 'active']).order('created_at', { ascending: true });
  if (r.error) throw r.error;
  const L = r.data;
  const cols = [['new', 'New']].concat(STAGES);
  const colOf = l => l.status === 'new' ? 'new' : l.stage;
  const total = L.reduce((t, l) => t + (Number(l.value) || 0), 0);
  const dueN = L.filter(isDue).length;

  const card = l => {
    const due = isDue(l);
    return '<a class="lcard" draggable="true" data-id="' + l.id + '" href="#/lead/' + l.id + '">' +
      '<div class="lc-top"><span class="av">' + esc(initials(l)) + '</span><div class="lc-who"><b>' + esc(l.name || l.email || 'Unknown') + '</b>' + (l.company ? '<span>' + esc(l.company) + '</span>' : '') + '</div>' + (l.unread ? '<span class="dot" title="New reply"></span>' : '') + '</div>' +
      (l.vehicle_interest ? '<div class="lc-veh">' + esc(l.vehicle_interest) + '</div>' : '') +
      '<div class="lc-chips">' + (l.value ? '<span class="chip val">' + gbp(l.value) + '</span>' : '') + (l.wants_finance ? '<span class="chip">Finance</span>' : '') +
      (l.next_action ? '<span class="chip ' + (due ? 'due' : '') + '">' + esc(l.next_action) + (l.next_action_date ? ' · ' + fmtDate(l.next_action_date) : '') + '</span>' : '') + '</div>' +
      '<div class="lc-foot"><span class="lc-age">' + (ageDays(l.created_at) === 0 ? 'Today' : ageDays(l.created_at) + 'd old') + '</span><button type="button" class="mv" data-mv="' + l.id + '">Move</button></div></a>';
  };

  v.innerHTML = '<div class="top"><h1>Pipeline</h1><div class="bsum"><span><b>' + L.length + '</b> in play</span><span><b>' + gbp(total) + '</b> pipeline</span>' + (dueN ? '<span class="due"><b>' + dueN + '</b> need action</span>' : '') + '</div></div>' +
    '<div class="row" style="margin-bottom:12px;max-width:420px"><input id="bq" placeholder="Filter cards…"></div>' +
    '<div class="board">' + cols.map(c => {
      const items = L.filter(l => colOf(l) === c[0]);
      const sum = items.reduce((t, l) => t + (Number(l.value) || 0), 0);
      return '<div class="col" data-col="' + c[0] + '" style="--c:' + (STAGE_COL[c[0]] || '#999') + '"><h3><span class="cd"></span>' + c[1] + '<span class="cn">' + items.length + '</span></h3>' + (sum ? '<div class="csum">' + gbp(sum) + '</div>' : '') + '<div class="cards">' + items.map(card).join('') + '</div><div class="ph">Drop here</div></div>';
    }).join('') + '</div>' +
    '<div class="closebar" id="closebar"><div class="cz won" data-close="won">Drop here: <b>Won</b></div><div class="cz lost" data-close="lost">Drop here: <b>Lost</b></div></div>';

  $('#bq', v).addEventListener('input', e => {
    const q = e.target.value.toLowerCase().trim();
    $$('.lcard', v).forEach(c => { c.style.display = !q || c.textContent.toLowerCase().includes(q) ? '' : 'none'; });
  });

  async function moveLead(lead, to) {
    try {
      const upd = to === 'new' ? { status: 'new', stage: 'enquiry' } : { status: 'active', stage: to };
      const u = await sb.from('leads').update(upd).eq('id', lead.id); if (u.error) throw u.error;
      const ins = await sb.from('activities').insert({ lead_id: lead.id, type: 'status', subject: to === 'new' ? 'Moved back to New' : 'Stage: ' + stageName(to) });
      if (ins.error) throw ins.error;
      toast('Moved to ' + (cols.find(c => c[0] === to) || [0, to])[1]);
      route();
    } catch (err) { fail(err, 'Could not move'); route(); }
  }
  $$('[data-mv]', v).forEach(b => b.addEventListener('click', e => {
    e.preventDefault(); e.stopPropagation();
    const lead = L.find(l => l.id === b.dataset.mv); const cur = colOf(lead);
    openModal('Move ' + (lead.name || lead.email || 'lead'), '<div class="movelist">' + cols.map(c => '<button type="button" class="mvopt' + (c[0] === cur ? ' cur' : '') + '" data-to="' + c[0] + '" style="--c:' + (STAGE_COL[c[0]] || '#999') + '"><i></i>' + c[1] + (c[0] === cur ? '<em>current</em>' : '') + '</button>').join('') + '<div class="mvend"><button type="button" class="btn good" data-end="won">Mark won</button><button type="button" class="btn bad" data-end="lost">Mark lost</button></div></div>', root => {
      $$('[data-to]', root).forEach(x => x.addEventListener('click', () => { closeModal(); if (x.dataset.to !== cur) moveLead(lead, x.dataset.to); }));
      $$('[data-end]', root).forEach(x => x.addEventListener('click', () => { closeModal(); closeLeadModal(lead, x.dataset.end, () => route()); }));
    });
  }));

  let dragId = null;
  const bar = $('#closebar', v);
  $$('.lcard', v).forEach(c => {
    c.addEventListener('dragstart', e => { dragId = c.dataset.id; e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; setTimeout(() => { c.classList.add('dragging'); bar.classList.add('show'); }, 0); });
    c.addEventListener('dragend', () => { dragId = null; c.classList.remove('dragging'); bar.classList.remove('show'); $$('.over', v).forEach(x => x.classList.remove('over')); });
  });
  const hover = (el, on) => el.classList.toggle('over', on);
  [].concat($$('.col', v), $$('.cz', v)).forEach(z => {
    z.addEventListener('dragover', e => { if (dragId) { e.preventDefault(); hover(z, true); } });
    z.addEventListener('dragleave', e => { if (!z.contains(e.relatedTarget)) hover(z, false); });
    z.addEventListener('drop', async e => {
      e.preventDefault(); hover(z, false);
      const id = dragId || e.dataTransfer.getData('text/plain'); const lead = L.find(l => l.id === id); if (!lead) return;
      if (z.dataset.close) return closeLeadModal(lead, z.dataset.close, () => route());
      const to = z.dataset.col; if (colOf(lead) === to) return;
      moveLead(lead, to);
    });
  });
}

/* ---------- unmatched inbox ---------- */
async function viewUnmatched(v) {
  const [r, ls] = await Promise.all([
    sb.from('inbox').select('*').eq('handled', false).order('created_at', { ascending: false }),
    sb.from('leads').select('id,name,company,email,vehicle_interest').order('created_at', { ascending: false })
  ]);
  if (r.error) throw r.error;
  const leads = ls.data || [];
  v.innerHTML = '<div class="top"><h1>Unmatched emails</h1></div><p class="muted">Emails that arrived at your reply address but could not be matched to a lead. Attach each to a lead, or dismiss it. A copy of each was also forwarded to your normal mailbox.</p>' +
    (r.data.length ? r.data.map(m => '<div class="card" data-id="' + m.id + '"><div class="meta muted small">' + fmtDT(m.created_at) + ' · from ' + esc(m.from_name ? m.from_name + ' <' + m.from_email + '>' : m.from_email) + '</div><h2 style="margin:4px 0">' + esc(m.subject) + '</h2><pre style="white-space:pre-wrap;font:inherit;margin:0 0 12px">' + esc(m.body) + '</pre><div class="row"><select data-lead><option value="">Attach to lead…</option>' + leads.map(l => '<option value="' + l.id + '">' + esc((l.name || l.email || 'Unknown') + (l.company ? ' · ' + l.company : '') + (l.vehicle_interest ? ' · ' + l.vehicle_interest : '')) + '</option>').join('') + '</select><button class="btn pri sm" type="button" data-attach>Attach</button><button class="btn ghost sm" type="button" data-dismiss>Dismiss</button></div></div>').join('') : '<div class="empty">Nothing unmatched.</div>');
  $$('[data-attach]', v).forEach(b => b.addEventListener('click', async () => {
    const card = b.closest('[data-id]'), lid = $('[data-lead]', card).value; if (!lid) return toast('Choose a lead first', true);
    const m = r.data.find(x => x.id === card.dataset.id);
    const a = await sb.from('activities').insert({ lead_id: lid, type: 'email_in', subject: m.subject, body: m.body, meta: { from: m.from_email, from_name: m.from_name, email_id: m.email_id } });
    if (a.error) return fail(a.error);
    await sb.from('leads').update({ unread: true, last_inbound_at: new Date().toISOString() }).eq('id', lid);
    await sb.from('inbox').update({ handled: true }).eq('id', m.id);
    toast('Attached'); route();
  }));
  $$('[data-dismiss]', v).forEach(b => b.addEventListener('click', async () => {
    const u = await sb.from('inbox').update({ handled: true }).eq('id', b.closest('[data-id]').dataset.id); if (u.error) return fail(u.error);
    route();
  }));
}

/* ---------- lead detail ---------- */
async function viewLead(v, id) {
  const r = await sb.from('leads').select('*, partner_requests(*, partner_request_recipients(*, partners(name,email)))').eq('id', id).single();
  if (r.error) throw r.error;
  const lead = r.data;
  const [acts, quotes] = await Promise.all([
    sb.from('activities').select('*').eq('lead_id', id).order('created_at', { ascending: false }),
    sb.from('quotes').select('*').eq('lead_id', id).order('created_at', { ascending: false })
  ]);
  const allA = acts.data || [], Q = quotes.data || [];
  await loadMarket();
  const isPartnerAct = a => a.type === 'partner_request' || (a.type === 'email_in' && a.meta && a.meta.channel === 'partner');
  const A = allA.filter(a => !isPartnerAct(a)), PA = allA.filter(isPartnerAct);
  const newestIn = (allA.find(x => x.type === 'email_in') || {}).id;
  const reqs = (lead.partner_requests || []).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const open = lead.status === 'new' || lead.status === 'active';
  const pnames = {};
  reqs.forEach(rq => (rq.partner_request_recipients || []).forEach(x => { if (x.partners) { pnames[x.partner_id] = x.partners.name; if (x.partners.email) pnames[x.partners.email.toLowerCase()] = x.partners.name; } }));

  const closedBox = !open ? '<div class="help" style="margin-bottom:12px"><b>' + (lead.status === 'won' ? 'Won' : 'Lost') + '</b> on ' + fmtDate(lead.closed_at) + (lead.closed_reason ? ' · ' + esc(lead.closed_reason) : '') + (lead.closed_note ? '<br>' + esc(lead.closed_note) : '') + '</div>' : '';

  v.innerHTML = '<div class="top"><div><a href="#/leads" class="small">← All leads</a><h1>' + esc(lead.name || lead.email || 'Lead') + ' ' + pill(lead) + '</h1><span class="muted small">Received ' + fmtDT(lead.created_at) + ' · ' + esc(lead.source || '') + (lead.wants_finance ? ' · wants finance' : '') + '</span></div></div>' +
    '<div class="actions">' +
    actGroup('Contact lead', '<button class="btn ghost" type="button" id="aEmail">Email</button>' + phoneLinks(lead.phone)) +
    actGroup('Contact partners', '<button class="btn ghost" type="button" id="aPartner">Ask for prices</button>') +
    actGroup('Deal update', '<button class="btn ghost" type="button" id="aQuote">New quote</button>' +
      (lead.status === 'new' ? '<button class="btn ghost" type="button" id="aStart">Start working</button>' : '') +
      (open ? '<button class="btn ghost won" type="button" id="aWon">Mark won</button><button class="btn ghost lost" type="button" id="aLost">Mark lost</button>' : '<button class="btn ghost" type="button" id="aReopen">Reopen</button>')) +
    '</div>' + closedBox +
    '<div class="cols2"><div><div class="card"><h2>Details</h2>' +
    (open ? '<div class="field"><label>Stage</label><select id="stageSel">' + STAGES.map(s => '<option value="' + s[0] + '"' + (lead.stage === s[0] ? ' selected' : '') + '>' + s[1] + '</option>').join('') + '</select></div>' : '') +
    '<div id="lf">' + leadForm(lead) + '</div><button class="btn pri" type="button" id="saveLead">Save details</button></div>' +
    '<div class="card"><h2>Quotes</h2>' + (Q.length ? '<table><thead><tr><th>Number</th><th>Total inc VAT</th><th>Valid until</th><th></th></tr></thead><tbody>' + Q.map(q => '<tr><td>' + esc(q.number) + '<br><span class="muted small">' + fmtDate(q.created_at) + (q.sent_at ? ' · sent ' + fmtDate(q.sent_at) : '') + '</span></td><td>' + gbp(q.total) + '</td><td>' + fmtDate(q.valid_until) + '</td><td style="white-space:nowrap"><button class="btn ghost sm" type="button" data-dl="' + q.id + '">PDF</button> <button class="btn ghost sm" type="button" data-sendq="' + q.id + '">Email</button></td></tr>').join('') + '</tbody></table>' : '<div class="empty">No quotes yet.</div>') + '</div>' +
    '</div>' +
    '<div>' + marketCard(lead) + '<div class="card"><h2>Timeline</h2><div class="field"><textarea id="noteText" placeholder="Add a note, e.g. phone call summary…" style="min-height:64px"></textarea></div><div class="tlbar"><button class="btn ghost sm" type="button" id="addNote">Add note</button><span class="grow"></span><button class="linkbtn" type="button" id="tlOpen">Expand all</button><button class="linkbtn" type="button" id="tlShut">Collapse all</button></div><div class="tl">' +
    (A.length ? A.map(a => tlItem(a, lead.unread && a.id === newestIn)).join('') : '<div class="empty">Nothing yet.</div>') +
    '</div></div>' +
    '<div class="card"><h2>Partners</h2>' + (reqs.length ? reqs.map(rq => partnerBlock(rq)).join('') : '<div class="empty">No price requests sent yet.</div>') + (PA.length ? '<h3 style="margin:14px 0 8px">Messages <span class="muted small">(' + PA.length + ')</span></h3><div class="plist">' + PA.map(a => tlItem(a, lead.unread && a.id === newestIn, pnames)).join('') + '</div>' : '') + '</div>' +
    '</div></div>';

  if (lead.unread) sb.from('leads').update({ unread: false }).eq('id', id).then(() => refreshNavCount());
  const reload = () => route();
  const logStatus = (subject, body) => sb.from('activities').insert({ lead_id: id, type: 'status', subject, body: body || null });

  $('#saveLead', v).addEventListener('click', async e => {
    try {
      await busy(e.target, async () => {
        const d = readLeadForm($('#lf', v));
        const u = await sb.from('leads').update(d).eq('id', id); if (u.error) throw u.error;
      });
      toast('Saved'); reload();
    } catch (err) { fail(err, 'Could not save'); }
  });
  const stageSel = $('#stageSel', v);
  if (stageSel) stageSel.addEventListener('change', async () => {
    try {
      const u = await sb.from('leads').update({ stage: stageSel.value, status: 'active' }).eq('id', id); if (u.error) throw u.error;
      await logStatus('Stage: ' + stageName(stageSel.value)); toast('Stage updated'); reload();
    } catch (err) { fail(err); }
  });
  const aStart = $('#aStart', v);
  if (aStart) aStart.addEventListener('click', async () => {
    const u = await sb.from('leads').update({ status: 'active' }).eq('id', id); if (u.error) return fail(u.error);
    await logStatus('Started working on this lead'); reload();
  });
  $('#addNote', v).addEventListener('click', async () => {
    const t = $('#noteText', v).value.trim(); if (!t) return;
    const r2 = await sb.from('activities').insert({ lead_id: id, type: 'note', body: t }); if (r2.error) return fail(r2.error);
    reload();
  });
  $('#tlOpen', v).addEventListener('click', () => $$('.tl details.ti', v).forEach(d => { d.open = true; }));
  $('#tlShut', v).addEventListener('click', () => $$('.tl details.ti', v).forEach(d => { d.open = false; }));
  const won = $('#aWon', v), lost = $('#aLost', v), reopen = $('#aReopen', v);
  if (won) won.addEventListener('click', () => closeLeadModal(lead, 'won', reload));
  if (lost) lost.addEventListener('click', () => closeLeadModal(lead, 'lost', reload));
  if (reopen) reopen.addEventListener('click', async () => {
    const u = await sb.from('leads').update({ status: 'active', closed_at: null, closed_reason: null, closed_note: null }).eq('id', id); if (u.error) return fail(u.error);
    await logStatus('Reopened'); reload();
  });
  const aOpts = $('#aOpts', v); if (aOpts) aOpts.addEventListener('click', () => optionsModal(lead, MARKET));
  $('#aEmail', v).addEventListener('click', () => emailModal(lead, Q, null, reload));
  $('#aPartner', v).addEventListener('click', () => partnerModal(lead, reload));
  $('#aQuote', v).addEventListener('click', () => quoteModal(lead, reqs, Q, reload));
  $$('[data-dl]', v).forEach(b => b.addEventListener('click', async () => {
    const q = Q.find(x => x.id === b.dataset.dl);
    const s = await sb.storage.from('quotes').createSignedUrl(q.pdf_path, 300);
    if (s.error) return fail(s.error, 'Could not open PDF');
    window.open(s.data.signedUrl, '_blank', 'noopener');
  }));
  $$('[data-sendq]', v).forEach(b => b.addEventListener('click', () => emailModal(lead, Q, Q.find(x => x.id === b.dataset.sendq), reload)));
  $$('[data-saveprice]', v).forEach(b => b.addEventListener('click', async () => {
    const row = b.closest('.prow');
    const price = num($('[data-f=price]', row).value);
    const u = await sb.from('partner_request_recipients').update({
      price, availability: $('[data-f=avail]', row).value.trim() || null, note: $('[data-f=note]', row).value.trim() || null,
      replied_at: price != null ? new Date().toISOString() : null
    }).eq('id', b.dataset.saveprice);
    if (u.error) return fail(u.error); toast('Saved'); reload();
  }));
}

const TL = { email_out: ['↗', 'Sent'], email_in: ['↙', 'Reply'], note: ['✎', 'Note'], status: ['•', 'Update'], quote: ['£', 'Quote'], partner_request: ['?', 'Request sent'], enquiry: ['★', 'Enquiry'] };
function tlItem(a, open, pn) {
  const m = a.meta || {}, t = TL[a.type] || ['•', a.type];
  const body = String(a.body || '').trim();
  let people = a.type === 'email_in' ? (m.from_name ? m.from_name + ' <' + m.from + '>' : m.from || '') : [].concat(m.to || []).join(', ');
  if (pn) { const nm = pn[m.partner_id] || pn[String(m.from || '').toLowerCase()] || pn[String([].concat(m.to || [])[0] || '').toLowerCase()]; if (nm) people = nm; }
  const pv = body.replace(/^(hi|hello|dear)\b[^\n]{0,40},\s*\n+/i, '').replace(/\s+/g, ' ').slice(0, 110);
  const head = '<span class="ic">' + t[0] + '</span><span class="sm"><span class="lbl">' + t[1] + (people ? ' · ' + (a.type === 'email_in' ? 'from ' : 'to ') + esc(people) : '') + '</span><b>' + esc(a.subject || (a.type === 'note' ? 'Note' : labelType(a.type))) + '</b>' + (body ? '<span class="pv">' + esc(pv) + '</span>' : '') + '</span><time>' + fmtDT(a.created_at) + '</time>';
  if (!body) return '<div class="ti ' + esc(a.type) + ' flat"><div class="tis">' + head + '</div></div>';
  const files = [].concat(m.attachments || []).filter(Boolean);
  return '<details class="ti ' + esc(a.type) + '"' + (open ? ' open' : '') + '><summary class="tis">' + head + '<span class="chev">▾</span></summary><div class="tb">' +
    (m.cc && m.cc.length ? '<div class="th">Cc ' + esc([].concat(m.cc).join(', ')) + '</div>' : '') +
    (files.length ? '<div class="th">' + files.map(f => '<span class="chip">' + esc(f) + '</span>').join(' ') + (a.type === 'email_in' ? ' <span class="muted small">(attachments are in your Zoho copy)</span>' : '') + '</div>' : '') +
    '<pre>' + esc(body) + '</pre></div></details>';
}
const actGroup = (label, html) => '<div class="agrp"><span class="agl">' + label + '</span><div class="abtns">' + html + '</div></div>';
function phoneLinks(phone) {
  const raw = String(phone || '').trim(); if (!raw) return '';
  let d = raw.replace(/[^\d+]/g, '');
  let intl = d.startsWith('+') ? d.slice(1) : d.startsWith('00') ? d.slice(2) : d.startsWith('0') ? '44' + d.slice(1) : d;
  return '<a class="btn ghost" href="tel:+' + intl + '">Call</a><a class="btn ghost" href="https://wa.me/' + intl + '" target="_blank" rel="noopener">WhatsApp</a>';
}
const labelType = t => ({ enquiry: 'Enquiry', note: 'Note', email_out: 'Email sent', email_in: 'Reply received', partner_request: 'Partner request', quote: 'Quote', status: 'Status' }[t] || t);

function partnerBlock(rq) {
  const rec = (rq.partner_request_recipients || []).slice().sort((a, b) => String(a.partners && a.partners.name).localeCompare(String(b.partners && b.partners.name)));
  const prices = rec.map(x => x.price).filter(p => p != null).map(Number);
  const best = prices.length ? Math.min.apply(null, prices) : null;
  return '<div class="preq"><div class="small muted" style="margin-bottom:6px">' + fmtDT(rq.created_at) + ' · ' + esc(rq.vehicle || '') + (rq.quantity ? ' × ' + esc(rq.quantity) : '') + '</div>' +
    rec.map(x => {
      const isBest = best != null && Number(x.price) === best && prices.length > 1;
      return '<div class="prow' + (isBest ? ' best' : '') + '"><div class="pn"><b>' + esc(x.partners && x.partners.name) + '</b>' + (isBest ? ' <span class="chip val">Best price</span>' : '') + '<span class="muted small">' + (x.sent_at ? 'sent ' + fmtDate(x.sent_at) : 'not sent') + '</span></div>' +
        '<div class="pf"><label>Price ex VAT<input data-f="price" inputmode="decimal" placeholder="£" value="' + esc(x.price == null ? '' : x.price) + '"></label><label>Availability<input data-f="avail" value="' + esc(x.availability) + '"></label></div>' +
        '<div class="pf one"><label>Note<input data-f="note" value="' + esc(x.note) + '"></label><button class="btn ghost sm" type="button" data-saveprice="' + x.id + '">Save</button></div></div>';
    }).join('') + '</div>';
}

/* ---------- won / lost ---------- */
function closeLeadModal(lead, outcome, done) {
  const reasons = (settings.lost_reasons || 'Other').split('\n').map(s => s.trim()).filter(Boolean);
  const html = outcome === 'lost'
    ? '<div class="field"><label>Reason lost</label><select id="cReason">' + reasons.map(x => '<option>' + esc(x) + '</option>').join('') + '</select></div>'
    : '<div class="field"><label>Final sale value ex VAT (£)</label><input id="cValue" inputmode="decimal" value="' + esc(lead.value == null ? '' : lead.value) + '"></div><div class="field"><label>Why did we win? (optional)</label><input id="cReason" placeholder="e.g. price, speed, finance"></div>';
  openModal(outcome === 'won' ? 'Mark as won' : 'Mark as lost', html + '<div class="field"><label>Note (optional)</label><textarea id="cNote"></textarea></div><div class="mfoot"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn ' + (outcome === 'won' ? 'good' : 'bad') + '" type="button" id="cGo">Confirm</button></div>', root => {
    $('#cGo', root).addEventListener('click', async e => {
      try {
        await busy(e.target, async () => {
          const reason = ($('#cReason', root).value || '').trim() || null;
          const note = $('#cNote', root).value.trim() || null;
          const upd = { status: outcome, closed_at: new Date().toISOString(), closed_reason: reason, closed_note: note };
          if (outcome === 'won' && $('#cValue', root).value.trim() !== '') upd.value = num($('#cValue', root).value);
          const u = await sb.from('leads').update(upd).eq('id', lead.id); if (u.error) throw u.error;
          await sb.from('activities').insert({ lead_id: lead.id, type: 'status', subject: outcome === 'won' ? 'Marked as won' : 'Marked as lost', body: [reason, note].filter(Boolean).join(' · ') || null });
        });
        closeModal(); toast(outcome === 'won' ? 'Marked as won' : 'Marked as lost'); done();
      } catch (err) { fail(err); }
    });
  });
}

/* ---------- email ---------- */
async function loadTemplates(kind) {
  const r = await sb.from('templates').select('*').eq('kind', kind).order('name');
  return r.data || [];
}
async function emailModal(lead, quotes, preQuote, done) {
  const T = await loadTemplates('email');
  const withPdf = quotes.filter(q => q.pdf_path);
  const qctx = q => q ? { quote_number: q.number, quote_total: gbp(q.total), quote_valid_until: fmtDate(q.valid_until) } : {};
  const sig = settings.email_signature || '';
  openModal('Email ' + (lead.name || lead.email || ''), 
    '<div class="field"><label>Template</label><select id="eT"><option value="">Blank</option>' + T.map(t => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select></div>' +
    '<div class="row"><div class="field"><label>To</label><input id="eTo" value="' + esc(lead.email) + '"></div><div class="field"><label>Cc (optional)</label><input id="eCc"></div></div>' +
    '<div class="field"><label>Subject</label><input id="eS"></div><div class="field"><label>Message</label><textarea id="eB" style="min-height:220px"></textarea></div>' +
    '<div class="field"><label>Attach quote PDF</label><select id="eQ"><option value="">None</option>' + withPdf.map(q => '<option value="' + q.id + '"' + (preQuote && preQuote.id === q.id ? ' selected' : '') + '>' + esc(q.number) + ' · ' + gbp(q.total) + '</option>').join('') + '</select></div>' +
    '<div class="mfoot"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn pri" type="button" id="eGo">Send email</button></div>', root => {
      const apply = () => {
        const t = T.find(x => x.id === $('#eT', root).value);
        const q = withPdf.find(x => x.id === $('#eQ', root).value) || preQuote;
        const ctx = leadCtx(lead, qctx(q));
        if (t) { $('#eS', root).value = fill(t.subject, ctx); $('#eB', root).value = fill(t.body, ctx).trim() + (sig ? '\n\n' + sig : ''); }
        else if (!$('#eB', root).value) { $('#eB', root).value = 'Hi ' + ctx.first_name + ',\n\n' + (sig ? '\n\n' + sig : ''); }
      };
      $('#eT', root).addEventListener('change', apply);
      if (preQuote) { const qt = T.find(t => /quot/i.test(t.name)); if (qt) $('#eT', root).value = qt.id; }
      apply();
      $('#eGo', root).addEventListener('click', async e => {
        try {
          await busy(e.target, async () => {
            const attachments = [];
            const qid = $('#eQ', root).value;
            if (qid) {
              const q = withPdf.find(x => x.id === qid);
              const f = await sb.storage.from('quotes').download(q.pdf_path); if (f.error) throw f.error;
              attachments.push({ filename: q.number + '.pdf', content_base64: window.RaadPdf.toBase64(new Uint8Array(await f.data.arrayBuffer())) });
            }
            await api('/api/send-email', { lead_id: lead.id, kind: 'email', to: $('#eTo', root).value, cc: $('#eCc', root).value, subject: $('#eS', root).value, body: $('#eB', root).value, attachments });
            if (qid) await sb.from('quotes').update({ sent_at: new Date().toISOString() }).eq('id', qid);
            if (lead.status === 'new') await sb.from('leads').update({ status: 'active' }).eq('id', lead.id);
          });
          closeModal(); toast('Email sent'); done();
        } catch (err) { fail(err, 'Not sent'); }
      });
    });
}

/* ---------- partner price requests ---------- */
async function partnerModal(lead, done) {
  const [T, P] = await Promise.all([loadTemplates('partner_request'), sb.from('partners').select('*').eq('active', true).order('name')]);
  const partners = P.data || [];
  if (!partners.length) return toast('Add some partners first (Partners page).', true);
  openModal('Ask partners for a price',
    '<div class="field"><label>Template</label><select id="pT">' + T.map(t => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select></div>' +
    '<div class="row"><div class="field"><label>Vehicle</label><input id="pV" value="' + esc(lead.vehicle_interest) + '"></div><div class="field"><label>Quantity</label><input id="pQ" value="1"></div></div>' +
    '<div class="field"><label>Specification and notes for the partner</label><textarea id="pSpec" style="min-height:70px" placeholder="e.g. L3 H2, 2.0 BlueHDi 140, white, delivered to Heysham"></textarea></div>' +
    '<div class="field"><label>Subject</label><input id="pS"></div><div class="field"><label>Message (merge fields are filled for each partner)</label><textarea id="pB" style="min-height:150px"></textarea></div>' +
    '<div class="field"><label>Send to</label>' + partners.map(p => '<label style="font-weight:500;color:inherit"><input type="checkbox" style="width:auto" data-p="' + p.id + '" checked> ' + esc(p.name) + ' <span class="muted small">' + esc(p.email) + '</span></label>').join('') + '</div>' +
    '<div class="help" id="pPrev"></div><p class="small muted">Customer details are never included. Each partner gets their own email, and replies come to your usual inbox. Log their prices on the lead afterwards.</p>' +
    '<div class="mfoot"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn pri" type="button" id="pGo">Send requests</button></div>', root => {
      const ctxFor = p => ({ vehicle: $('#pV', root).value, quantity: $('#pQ', root).value, spec: $('#pSpec', root).value || 'as per vehicle', partner_contact: (p && (p.contact_name || (p.name + ' team'))) || 'there', partner_name: p ? p.name : '', my_name: settings.my_name || '' });
      const chosen = () => partners.filter(p => $('[data-p="' + p.id + '"]', root).checked);
      const preview = () => { const p = chosen()[0]; $('#pPrev', root).innerHTML = p ? '<b>Preview for ' + esc(p.name) + ':</b><br>' + esc(fill($('#pS', root).value, ctxFor(p))) + '<br><br>' + esc(fill($('#pB', root).value, ctxFor(p))).replace(/\n/g, '<br>') : 'Select at least one partner.'; };
      const apply = () => { const t = T.find(x => x.id === $('#pT', root).value); if (t) { $('#pS', root).value = t.subject || ''; $('#pB', root).value = t.body || ''; } preview(); };
      $('#pT', root).addEventListener('change', apply);
      $$('input,textarea', root).forEach(i => i.addEventListener('input', preview));
      $$('[data-p]', root).forEach(i => i.addEventListener('change', preview));
      apply();
      $('#pGo', root).addEventListener('click', async e => {
        const sel = chosen();
        if (!sel.length) return toast('Select at least one partner.', true);
        try {
          let ok = 0, bad = [];
          await busy(e.target, async () => {
            const rq = await sb.from('partner_requests').insert({ lead_id: lead.id, vehicle: $('#pV', root).value, spec: $('#pSpec', root).value, quantity: $('#pQ', root).value, subject: $('#pS', root).value, body: $('#pB', root).value }).select().single();
            if (rq.error) throw rq.error;
            for (const p of sel) {
              const c = ctxFor(p);
              const rec = await sb.from('partner_request_recipients').insert({ request_id: rq.data.id, partner_id: p.id }).select().single();
              try {
                const body = fill($('#pB', root).value, c).trim() + (settings.email_signature ? '\n\n' + settings.email_signature : '');
                await api('/api/send-email', { lead_id: lead.id, kind: 'partner_request', partner_id: p.id, to: p.email, subject: fill($('#pS', root).value, c), body });
                if (rec.data) await sb.from('partner_request_recipients').update({ sent_at: new Date().toISOString() }).eq('id', rec.data.id);
                ok++;
              } catch (err) { bad.push(p.name + ': ' + err.message); }
            }
          });
          closeModal();
          if (bad.length) toast('Sent ' + ok + '. Failed: ' + bad.join('; '), true); else toast('Sent to ' + ok + ' partner' + (ok === 1 ? '' : 's'));
          done();
        } catch (err) { fail(err, 'Not sent'); }
      });
    });
}

/* ---------- quotes ---------- */
function quoteModal(lead, reqs, quotes, done) {
  const vatRate = Number(settings.vat_rate || 20);
  const lines = [{ description: lead.vehicle_interest || 'Vehicle', qty: 1, unit: lead.value != null ? lead.value : '' }, { description: 'Delivery, registration and handover on the Isle of Man', qty: 1, unit: 0 }];
  const lineRow = (l, i) => '<tr data-i="' + i + '"><td><input data-k="description" placeholder="Description" value="' + esc(l.description) + '"></td><td style="width:70px"><input data-k="qty" placeholder="Qty" inputmode="decimal" value="' + esc(l.qty) + '"></td><td style="width:120px"><input data-k="unit" placeholder="Unit £" inputmode="decimal" value="' + esc(l.unit) + '"></td><td style="width:34px"><button class="btn ghost sm" type="button" data-rm="' + i + '">×</button></td></tr>';
  openModal('New quote', 
    '<div class="field"><label>Vehicle description</label><input id="qV" value="' + esc(lead.vehicle_interest) + '"></div>' +
    '<div class="field"><label>Lines (prices excluding VAT)</label><table class="lines"><thead><tr><th>Description</th><th>Qty</th><th>Unit £</th><th></th></tr></thead><tbody id="qL"></tbody></table><button class="btn ghost sm" type="button" id="qAdd">Add line</button></div>' +
    '<div class="row"><div class="field"><label>VAT rate %</label><input id="qVat" value="' + vatRate + '"></div><div class="field"><label>Valid until</label><input id="qValid" type="date" value="' + addDays(Number(settings.quote_validity_days || 7)) + '"></div></div>' +
    '<div class="field"><label>Notes shown on the quote</label><textarea id="qN" style="min-height:90px">' + esc(settings.quote_notes || '') + '</textarea></div><div class="help" id="qTot"></div>' +
    '<div class="mfoot"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn pri" type="button" id="qGo">Create PDF</button></div>', root => {
      const body = $('#qL', root);
      const draw = () => { body.innerHTML = lines.map(lineRow).join(''); bindLines(); totals(); };
      const sync = () => { $$('tr[data-i]', body).forEach(tr => { const l = lines[+tr.dataset.i]; $$('input', tr).forEach(i => { l[i.dataset.k] = i.value; }); }); };
      const calc = () => {
        const sub = round2(lines.reduce((s, l) => s + (num(l.qty) || 0) * (num(l.unit) || 0), 0));
        const rate = num($('#qVat', root).value) || 0;
        const vat = round2(sub * rate / 100);
        return { sub, rate, vat, total: round2(sub + vat) };
      };
      const totals = () => { const t = calc(); $('#qTot', root).innerHTML = 'Subtotal ' + gbp(t.sub) + ' · VAT ' + gbp(t.vat) + ' · <b>Total ' + gbp(t.total) + '</b>'; };
      const bindLines = () => {
        $$('tr[data-i] input', body).forEach(i => i.addEventListener('input', () => { sync(); totals(); }));
        $$('[data-rm]', body).forEach(b => b.addEventListener('click', () => { sync(); lines.splice(+b.dataset.rm, 1); draw(); }));
      };
      $('#qAdd', root).addEventListener('click', () => { sync(); lines.push({ description: '', qty: 1, unit: '' }); draw(); });
      $('#qVat', root).addEventListener('input', totals);
      draw();
      $('#qGo', root).addEventListener('click', async e => {
        sync();
        const clean = lines.filter(l => (l.description || '').trim() || num(l.unit)).map(l => ({ description: l.description.trim(), qty: num(l.qty) || 1, unit: num(l.unit) || 0 }));
        if (!clean.length) return toast('Add at least one line.', true);
        const t = calc();
        try {
          let created;
          await busy(e.target, async () => {
            const ins = await sb.from('quotes').insert({ lead_id: lead.id, valid_until: $('#qValid', root).value || null, vehicle: $('#qV', root).value.trim() || null, lines: clean, vat_rate: t.rate, subtotal: t.sub, vat: t.vat, total: t.total, notes: $('#qN', root).value.trim() || null }).select().single();
            if (ins.error) throw ins.error;
            created = ins.data;
            const bytes = await window.RaadPdf.buildQuotePdf(created, lead, settings);
            const path = lead.id + '/' + created.number + '.pdf';
            const up = await sb.storage.from('quotes').upload(path, new Blob([bytes], { type: 'application/pdf' }), { upsert: true, contentType: 'application/pdf' });
            if (up.error) throw up.error;
            const u = await sb.from('quotes').update({ pdf_path: path }).eq('id', created.id); if (u.error) throw u.error;
            created.pdf_path = path;
            await sb.from('activities').insert({ lead_id: lead.id, type: 'quote', subject: 'Quote ' + created.number + ' created', body: gbp(t.total) + ' including VAT' });
            const upd = { value: t.sub, status: 'active' };
            if (['enquiry', 'sourcing'].includes(lead.stage)) upd.stage = 'quoted';
            await sb.from('leads').update(upd).eq('id', lead.id);
          });
          toast('Quote ' + created.number + ' created');
          emailModal(Object.assign({}, lead, { status: 'active' }), [created], created, done);
        } catch (err) { fail(err, 'Could not create the quote'); }
      });
    });
}

/* ---------- partners ---------- */
async function viewPartners(v) {
  const r = await sb.from('partners').select('*').order('name');
  if (r.error) throw r.error;
  v.innerHTML = '<div class="top"><h1>Partners</h1><button class="btn pri" type="button" id="addP">Add partner</button></div><p class="muted">Suppliers and dealers you ask for prices. Only active partners appear in the price-request list.</p>' +
    (r.data.length ? '<div class="tablewrap"><table><thead><tr><th>Name</th><th>Contact</th><th>Email</th><th>Notes</th><th></th></tr></thead><tbody>' + r.data.map(p => '<tr class="link" data-id="' + p.id + '"><td>' + esc(p.name) + (p.active ? '' : ' <span class="pill">inactive</span>') + '</td><td>' + esc(p.contact_name) + '</td><td>' + esc(p.email) + '</td><td>' + esc(p.notes) + '</td><td><button class="btn ghost sm" type="button">Edit</button></td></tr>').join('') + '</tbody></table></div>' : '<div class="empty">No partners yet.</div>');
  $('#addP', v).addEventListener('click', () => partnerForm({ active: true }));
  $$('tr[data-id]', v).forEach(tr => tr.addEventListener('click', () => partnerForm(r.data.find(p => p.id === tr.dataset.id))));
}
function partnerForm(p) {
  openModal(p.id ? 'Edit partner' : 'Add partner',
    '<div class="field"><label>Company name</label><input id="pn" value="' + esc(p.name) + '"></div><div class="row"><div class="field"><label>Contact name</label><input id="pc" value="' + esc(p.contact_name) + '"></div><div class="field"><label>Email</label><input id="pe" type="email" value="' + esc(p.email) + '"></div></div><div class="field"><label>Phone</label><input id="pp" value="' + esc(p.phone) + '"></div><div class="field"><label>Notes (makes they supply, terms…)</label><textarea id="pno">' + esc(p.notes) + '</textarea></div><div class="field"><label><input type="checkbox" id="pa" style="width:auto" ' + (p.active ? 'checked' : '') + '> Active</label></div>' +
    '<div class="mfoot">' + (p.id ? '<button class="btn bad" type="button" id="pdel" style="margin-right:auto">Delete</button>' : '') + '<button class="btn ghost" type="button" data-close>Cancel</button><button class="btn pri" type="button" id="psave">Save</button></div>', root => {
      $('#psave', root).addEventListener('click', async () => {
        const d = { name: $('#pn', root).value.trim(), contact_name: $('#pc', root).value.trim() || null, email: $('#pe', root).value.trim().toLowerCase(), phone: $('#pp', root).value.trim() || null, notes: $('#pno', root).value.trim() || null, active: $('#pa', root).checked };
        if (!d.name || !d.email) return toast('A name and an email are needed.', true);
        const q = p.id ? sb.from('partners').update(d).eq('id', p.id) : sb.from('partners').insert(d);
        const r = await q; if (r.error) return fail(r.error);
        closeModal(); route();
      });
      const del = $('#pdel', root);
      if (del) del.addEventListener('click', async () => {
        if (!confirm('Delete this partner and their price history?')) return;
        const r = await sb.from('partners').delete().eq('id', p.id); if (r.error) return fail(r.error);
        closeModal(); route();
      });
    });
}

/* ---------- templates ---------- */
const FIELD_HELP = '<div class="help">Merge fields: {{first_name}} {{customer_name}} {{company}} {{vehicle}} {{email}} {{phone}} {{my_name}}. Quote emails also: {{quote_number}} {{quote_total}} {{quote_valid_until}}. Partner requests: {{partner_contact}} {{partner_name}} {{vehicle}} {{spec}} {{quantity}}. Your signature is added when you send.</div>';
async function viewTemplates(v) {
  const r = await sb.from('templates').select('*').order('kind').order('name');
  if (r.error) throw r.error;
  const group = (kind, title) => '<div class="card"><h2>' + title + '</h2>' + (r.data.filter(t => t.kind === kind).map(t => '<div style="display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-top:1px solid var(--line)"><div><b>' + esc(t.name) + '</b><br><span class="muted small">' + esc(t.subject) + '</span></div><button class="btn ghost sm" type="button" data-t="' + t.id + '">Edit</button></div>').join('') || '<div class="empty">None yet.</div>') + '</div>';
  v.innerHTML = '<div class="top"><h1>Templates</h1><div class="actions" style="margin:0"><button class="btn pri" type="button" data-new="email">New email template</button><button class="btn pri" type="button" data-new="partner_request">New partner request template</button></div></div>' + group('email', 'Customer emails') + group('partner_request', 'Partner price requests');
  $$('[data-t]', v).forEach(b => b.addEventListener('click', () => templateForm(r.data.find(t => t.id === b.dataset.t))));
  $$('[data-new]', v).forEach(b => b.addEventListener('click', () => templateForm({ kind: b.dataset.new, name: '', subject: '', body: '' })));
}
function templateForm(t) {
  openModal(t.id ? 'Edit template' : 'New template',
    '<div class="field"><label>Name</label><input id="tn" value="' + esc(t.name) + '"></div><div class="field"><label>Subject</label><input id="ts" value="' + esc(t.subject) + '"></div><div class="field"><label>Body</label><textarea id="tb" style="min-height:240px">' + esc(t.body) + '</textarea></div>' + FIELD_HELP +
    '<div class="mfoot">' + (t.id ? '<button class="btn bad" type="button" id="tdel" style="margin-right:auto">Delete</button>' : '') + '<button class="btn ghost" type="button" data-close>Cancel</button><button class="btn pri" type="button" id="tsave">Save</button></div>', root => {
      $('#tsave', root).addEventListener('click', async () => {
        const d = { kind: t.kind, name: $('#tn', root).value.trim(), subject: $('#ts', root).value.trim(), body: $('#tb', root).value };
        if (!d.name) return toast('Give the template a name.', true);
        const r = await (t.id ? sb.from('templates').update(d).eq('id', t.id) : sb.from('templates').insert(d)); if (r.error) return fail(r.error);
        closeModal(); route();
      });
      const del = $('#tdel', root);
      if (del) del.addEventListener('click', async () => {
        if (!confirm('Delete this template?')) return;
        const r = await sb.from('templates').delete().eq('id', t.id); if (r.error) return fail(r.error);
        closeModal(); route();
      });
    });
}


/* ---------- market prices (fed by the price watch) ---------- */
let MARKET = null, marketAt = 0;
async function loadMarket() {
  if (MARKET && Date.now() - marketAt < 300000) return MARKET;
  const r = await sb.from('market').select('updated_at,data').eq('id', 1).maybeSingle();
  MARKET = r.data && r.data.data && r.data.data.own ? Object.assign({ updated: r.data.updated_at }, r.data.data) : null;
  marketAt = Date.now();
  return MARKET;
}
const STOP = new Set(['van', 'new', 'the', 'a', 'and', 'with', 'for', 'inc', 'vat', 'diesel', 'electric', 'petrol', 'panel', 'crew']);
const mtok = t => String(t || '').toLowerCase().replace(/[^a-z0-9. ]+/g, ' ').split(/\s+/).filter(x => x && !STOP.has(x));
function mscore(q, label) {
  if (q.length < 2) return 0;
  const set = new Set(mtok(label));
  return q.filter(x => set.has(x)).length / q.length;
}
function matchMarket(text, mk) {
  const q = mtok(text);
  const own = mk.own.map(o => ({ o, sc: mscore(q, o.t) })).filter(x => x.sc >= 0.6).sort((a, b) => b.sc - a.sc)[0];
  const specs = mk.specs.map(sp => ({ sp, sc: mscore(q, sp.l) })).filter(x => x.sc >= 0.6).sort((a, b) => b.sc - a.sc || b.sp.n - a.sp.n).slice(0, 3).map(x => x.sp);
  return { own: own ? own.o : null, specs };
}
const ago = iso => { const h = Math.round((Date.now() - new Date(iso)) / 36e5); return h < 1 ? 'just now' : h < 48 ? h + 'h ago' : Math.round(h / 24) + ' days ago'; };
function dealerLink(name, url) { return url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(name || 'listing') + ' ↗</a>' : esc(name || ''); }
function marketLines(o) {
  const diff = o.min != null ? o.p - o.min : null;
  return '<div class="mk"><div class="mkh">' + esc(o.t) + '</div>' +
    '<div class="mkg"><div><span class="muted small">Your price</span><b>' + gbp(o.p) + '</b></div><div><span class="muted small">Cheapest</span><b>' + gbp(o.min) + '</b></div><div><span class="muted small">Median</span><b>' + gbp(o.med) + '</b></div><div><span class="muted small">Rank</span><b>' + (o.rank ? o.rank + ' of ' + o.of : '–') + '</b></div></div>' +
    '<div class="small muted">' + (diff != null ? (diff > 0 ? '<span class="err">£' + diff.toLocaleString('en-GB') + ' above</span>' : diff < 0 ? '<span class="ok">£' + (-diff).toLocaleString('en-GB') + ' below</span>' : 'level with') + ' the cheapest advertised (' + dealerLink(o.minD, o.minU) + ') · ' : '') + o.n + ' comparable from ' + o.sellers + ' sellers' + (o.isl ? ' · cheapest on the Island ' + gbp(o.isl) + ' (' + esc(o.islD) + ')' : '') + '</div></div>';
}
function specLines(sp) {
  return '<div class="mk"><div class="mkh">' + esc(sp.l) + '</div>' +
    '<div class="mkg"><div><span class="muted small">Cheapest</span><b>' + gbp(sp.min) + '</b></div><div><span class="muted small">Median</span><b>' + gbp(sp.med) + '</b></div><div><span class="muted small">Highest</span><b>' + gbp(sp.max) + '</b></div><div><span class="muted small">List at</span><b>' + gbp(sp.listAt) + '</b></div></div>' +
    '<div class="small muted">' + sp.n + ' advertised by ' + sp.sellers + ' · cheapest ' + dealerLink(sp.minD, sp.minU) + (sp.neg === 'high' ? ' · <b>room to negotiate</b>' : '') + '</div></div>';
}
function marketCard(lead) {
  if (!MARKET) return '';
  const m = matchMarket(lead.vehicle_interest, MARKET);
  const body = (m.own ? marketLines(m.own) : '') + (m.own ? '' : m.specs.map(specLines).join(''));
  return '<div class="card"><h2>Market price</h2>' + (body || '<div class="empty" style="padding:10px">No close match for “' + esc(lead.vehicle_interest || 'this vehicle') + '” in the price watch. <a href="#/market">Search the market</a></div>') +
    '<div class="small muted" style="margin-top:8px">Ex VAT, new and pre-registered · price watch updated ' + ago(MARKET.updated) + ' · <a href="#/market">Search market</a></div>' + (modelFor(lead.vehicle_interest, MARKET) ? '<button class="btn sm" type="button" id="aOpts" style="margin-top:10px">Explore all options &amp; prices</button>' : '') + '</div>';
}
const MAKES = ['Mercedes-Benz', 'Land Rover', 'Volkswagen', 'Citroen', 'Vauxhall', 'Peugeot', 'Renault', 'Toyota', 'Nissan', 'Ford', 'Fiat', 'Kia', 'Isuzu', 'Mitsubishi', 'Maxus', 'Iveco'];
const mkBrand = t => { const x = String(t || '').replace('Citroën', 'Citroen'); return MAKES.find(m => x.toLowerCase().startsWith(m.toLowerCase())) || (x.split(' ')[0] || 'Other'); };
const SIZE_RULES = [
  ['Pick-ups & 4x4', /\b(ranger|hilux|land cruiser|defender|discovery|l200|navara|amarok|d-max|dmax)\b/],
  ['Small vans', /\b(berlingo|e-?partner|partner|combo|kangoo|transit connect|transit courier|e-transit courier|proace city|caddy|townstar|citan|doblo|express)\b/],
  ['Medium vans', /\b(e-?dispatch|dispatch|e-?expert|expert|transit custom|e-transit custom|vivaro|trafic|primastar|vito|transporter|proace|scudo|e-?vivaro)\b/],
  ['Large vans', /\b(relay|boxer|master|movano|interstar|sprinter|crafter|ducato|transit|daily|nv400|deliver)\b/]
];
const mkSize = t => { const x = String(t || '').toLowerCase().replace('citroën', 'citroen'); const r = SIZE_RULES.find(r => r[1].test(x)); return r ? r[0] : 'Other'; };

/* ---------- options explorer: every spec of a model, narrowed by what the customer wants ---------- */
function modelFor(text, mk) {
  const t = String(text || '').toLowerCase().replace('citroën', 'citroen');
  const models = Array.from(new Set(mk.specs.filter(x => x.tr !== undefined).map(x => x.make + '|' + x.model)));
  const hit = (a, b) => models.filter(m => { const [mak, mod] = m.split('|'); return a ? t.includes((mak + ' ' + mod).toLowerCase()) : t.includes(mod.toLowerCase()); })
    .sort((x, y) => y.length - x.length)[0];
  const m = hit(true) || hit(false);
  return m ? { make: m.split('|')[0], model: m.split('|')[1] } : null;
}
const FACETS = [
  ['au', 'Gearbox', x => x.au ? 'Automatic' : 'Manual'],
  ['tr', 'Trim', x => (x.tr || '').replace(/\b\w/g, c => c.toUpperCase())],
  ['ln', 'Length', x => x.ln ? 'L' + x.ln : ''],
  ['ht', 'Height', x => x.ht ? 'H' + x.ht : ''],
  ['bd', 'Body', x => ({ panel: 'Panel van', crew: 'Crew cab', tipper: 'Tipper', dropside: 'Dropside', chassis: 'Chassis cab' }[x.bd] || x.bd)],
  ['pw', 'Power', x => x.pw ? x.pw + 'PS' : ''],
  ['fu', 'Fuel', x => x.fu || '']
];
function optionsModal(lead, mk) {
  const mm = modelFor(lead.vehicle_interest, mk);
  const specs = mk.specs.filter(x => x.make === mm.make && x.model === mm.model && x.listAt);
  const m0 = matchMarket(lead.vehicle_interest, mk);
  const ref = m0.own ? { label: m0.own.t, price: m0.own.p } : m0.specs[0] ? { label: m0.specs[0].l, price: m0.specs[0].listAt } : null;
  const sel = {};
  const html = '<div class="help">All ' + esc(mm.make + ' ' + mm.model) + ' specs currently advertised, ex VAT. Tap what the customer wants and the list narrows. Each button shows the cheapest price with that option and what it adds over the cheapest option. Pick the other things they want first (for example diesel, L1) and the differences become like-for-like.</div><div id="ox"></div>';
  openModal(mm.make + ' ' + mm.model + ' options', html, root => {
    const draw = () => {
      const ok = (x, skip) => FACETS.every(f => f[0] === skip || sel[f[0]] === undefined || f[2](x) === sel[f[0]]);
      const hits = specs.filter(x => ok(x));
      let out = '';
      FACETS.forEach(f => {
        const vals = Array.from(new Set(specs.map(f[2]).filter(Boolean)));
        if (vals.length < 2) return;
        const from = {};
        vals.forEach(val => { const pool = specs.filter(x => ok(x, f[0]) && f[2](x) === val); if (pool.length) from[val] = Math.min.apply(null, pool.map(x => x.listAt)); });
        const keys = Object.keys(from).sort((a, b) => from[a] - from[b]);
        if (!keys.length) return;
        const base = from[keys[0]];
        out += '<div class="ofac"><div class="small muted">' + f[1] + '</div><div class="chips">' +
          keys.map(k => '<button type="button" class="chip' + (sel[f[0]] === k ? ' on' : '') + '" data-f="' + f[0] + '" data-v="' + esc(k) + '">' + esc(k) + ' <span class="muted">' + gbp(from[k]) + (from[k] > base ? ' (+' + (from[k] - base).toLocaleString('en-GB') + ')' : '') + '</span></button>').join('') + '</div></div>';
      });
      const lo = hits.length ? Math.min.apply(null, hits.map(x => x.listAt)) : null, hi = hits.length ? Math.max.apply(null, hits.map(x => x.listAt)) : null;
      const diff = p => ref ? (p < ref.price ? '<span class="ok">£' + (ref.price - p).toLocaleString('en-GB') + ' less</span>' : p > ref.price ? '<span class="err" style="display:inline;margin:0">£' + (p - ref.price).toLocaleString('en-GB') + ' more</span>' : 'same') : '';
      out += '<div class="osum">' + (hits.length ? '<b>' + hits.length + ' spec' + (hits.length > 1 ? 's' : '') + ' match</b> · indicative ' + gbp(lo) + (hi !== lo ? ' to ' + gbp(hi) : '') + (ref && lo < ref.price ? ' · cheapest is <span class="ok">£' + (ref.price - lo).toLocaleString('en-GB') + ' less</span> than ' + esc(ref.label) + ' (' + gbp(ref.price) + ')' : '') : 'Nothing matches that combination.') + '</div>' +
        (Object.keys(sel).length ? '<button type="button" class="btn ghost sm" id="oReset">Clear choices</button>' : '') +
        '<div class="tablewrap" style="margin-top:10px"><table><thead><tr><th>Spec</th><th>Indicative</th><th>Vs selected</th><th>Vans</th></tr></thead><tbody>' +
        hits.sort((a, b) => a.listAt - b.listAt).slice(0, 40).map(x => '<tr><td>' + esc(x.l) + '</td><td><b>' + gbp(x.listAt) + '</b><br><span class="small muted">cheapest ' + dealerLink(x.minD, x.minU) + '</span></td><td>' + diff(x.listAt) + '</td><td>' + x.n + '</td></tr>').join('') + '</tbody></table></div>' +
        '<div class="small muted" style="margin-top:8px">Indicative = cheapest advertised + your £' + mk.buffer + ' buffer, ex VAT. Specs with no trim named in the adverts are left out.</div>';
      $('#ox', root).innerHTML = out; stackTables(root);
    };
    root.onclick = e => {
      const b = e.target.closest('.chip'), r = e.target.closest('#oReset');
      if (r) { Object.keys(sel).forEach(k => delete sel[k]); return draw(); }
      if (!b || b.dataset.f === undefined) return;
      if (sel[b.dataset.f] === b.dataset.v) delete sel[b.dataset.f]; else sel[b.dataset.f] = b.dataset.v;
      draw();
    };
    draw();
  });
}
async function viewMarket(v) {
  const mk = await loadMarket();
  if (!mk) { v.innerHTML = '<div class="top"><h1>Market prices</h1></div><div class="card"><div class="empty">No market data yet. It arrives after the next price watch run once it is connected (see README).</div></div>'; return; }
  mk.own.forEach(o => { o._b = mkBrand(o.t); o._s = mkSize(o.t); });
  mk.specs.forEach(x => { x._b = mkBrand(x.l); x._s = mkSize(x.l); });
  const SIZES = ['Small vans', 'Medium vans', 'Large vans', 'Pick-ups & 4x4', 'Other'];
  const all = mk.specs.concat(mk.own);
  const brands = Array.from(new Set(all.map(x => x._b))).sort();
  let fs = '', fb = '';
  const cnt = (key, val) => mk.specs.filter(x => x[key] === val).length;
  const chips = (arr, key, cur) => '<button type="button" class="chip' + (cur === '' ? ' on' : '') + '" data-' + key + '="">All</button>' + arr.filter(a => cnt(key === 'sz' ? '_s' : '_b', a)).map(a => '<button type="button" class="chip' + (cur === a ? ' on' : '') + '" data-' + key + '="' + esc(a) + '">' + esc(a) + ' <span class="muted">' + cnt(key === 'sz' ? '_s' : '_b', a) + '</span></button>').join('');
  v.innerHTML = '<div class="top"><div><h1>Market prices</h1><span class="muted small">Ex VAT · updated ' + ago(mk.updated) + ' · list-at includes your £' + mk.buffer + ' buffer</span></div></div>' +
    '<div class="chips" id="cSz"></div><div class="chips" id="cBr"></div>' +
    '<div class="row" style="margin-bottom:14px"><input id="mq" placeholder="Search make, model, trim… e.g. transit custom limited"></div>' +
    '<div class="card"><h2>Your vans vs the market</h2><div id="mOwn"></div></div><div class="card"><h2 id="mSpecH">Every spec in the market</h2><div id="mSpec"></div></div>';
  const draw = () => {
    $('#cSz', v).innerHTML = chips(SIZES, 'sz', fs); $('#cBr', v).innerHTML = chips(brands, 'br', fb);
    const q = mtok($('#mq', v).value);
    const f = (label, x) => (!fs || x._s === fs) && (!fb || x._b === fb) && (!q.length || q.every(t => String(label).toLowerCase().includes(t)));
    const own = mk.own.filter(o => f(o.t, o)), sp = mk.specs.filter(x => f(x.l, x));
    $('#mSpecH', v).textContent = (fb || fs ? [fb, fs].filter(Boolean).join(' · ') + ' · ' : 'Every spec in the market · ') + sp.length + ' specs';
    $('#mOwn', v).innerHTML = own.length ? '<div class="tablewrap"><table><thead><tr><th>Van</th><th>You</th><th>Cheapest</th><th>Median</th><th>Rank</th></tr></thead><tbody>' + own.map(o => '<tr><td>' + esc(o.t) + '</td><td>' + gbp(o.p) + '</td><td>' + gbp(o.min) + '<br><span class="small muted">' + dealerLink(o.minD, o.minU) + '</span></td><td>' + gbp(o.med) + '</td><td>' + (o.rank ? o.rank + ' of ' + o.of : '–') + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="empty">None of your vans match.</div>';
    sp.sort((a, b) => a.min - b.min);
    $('#mSpec', v).innerHTML = sp.length ? '<div class="tablewrap"><table><thead><tr><th>Spec</th><th>Cheapest</th><th>Median</th><th>List at</th><th>Vans / sellers</th></tr></thead><tbody>' + sp.slice(0, 80).map(x => '<tr><td>' + esc(x.l) + '</td><td>' + gbp(x.min) + '<br><span class="small muted">' + dealerLink(x.minD, x.minU) + '</span></td><td>' + gbp(x.med) + '</td><td>' + gbp(x.listAt) + '</td><td>' + x.n + ' / ' + x.sellers + '</td></tr>').join('') + '</tbody></table></div>' + (sp.length > 80 ? '<div class="small muted" style="margin-top:8px">Showing the 80 cheapest of ' + sp.length + ' - narrow the filters.</div>' : '') : '<div class="empty">No match.</div>';
    stackTables(v);
  };
  v.addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    if ('sz' in b.dataset) fs = b.dataset.sz; else fb = b.dataset.br;
    draw();
  });
  $('#mq', v).addEventListener('input', draw); draw();
}

/* ---------- settings ---------- */
const SETTING_FIELDS = [
  ['company_name', 'Business name on quotes', 'input'], ['my_name', 'Your first name', 'input'],
  ['email_signature', 'Email signature', 'textarea'], ['vat_rate', 'Default VAT rate %', 'input'],
  ['quote_validity_days', 'Quotes valid for (days)', 'input'], ['quote_notes', 'Default notes on quotes', 'textarea'],
  ['legal_line', 'Legal line in the quote footer', 'textarea'], ['lost_reasons', 'Reasons for losing a lead (one per line)', 'textarea']
];
async function viewSettings(v) {
  v.innerHTML = '<div class="top"><h1>Settings</h1></div><div class="card" style="max-width:720px">' +
    SETTING_FIELDS.map(f => '<div class="field"><label>' + f[1] + '</label>' + (f[2] === 'textarea' ? '<textarea data-s="' + f[0] + '" style="min-height:90px">' + esc(settings[f[0]]) + '</textarea>' : '<input data-s="' + f[0] + '" value="' + esc(settings[f[0]]) + '">') + '</div>').join('') +
    '<button class="btn pri" type="button" id="sSave">Save settings</button></div>';
  $('#sSave', v).addEventListener('click', async e => {
    try {
      await busy(e.target, async () => {
        const rows = $$('[data-s]', v).map(i => ({ key: i.dataset.s, value: i.value }));
        const r = await sb.from('settings').upsert(rows); if (r.error) throw r.error;
        rows.forEach(x => { settings[x.key] = x.value; });
      });
      toast('Settings saved');
    } catch (err) { fail(err); }
  });
}

/* ---------- start ---------- */
sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') showLogin(); });
boot();
})();
