// Builds a quotation PDF in the browser with pdf-lib (loaded from the CDN in index.html).
(function () {
  // Standard PDF fonts only cover Latin-1 plus a few punctuation marks. Swap anything else for '?'.
  const EXTRA = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '•': '-', '…': '...', '€': 'EUR', ' ': ' ' };
  function clean(s) {
    return String(s == null ? '' : s).replace(/\r/g, '').split('').map(ch => {
      if (EXTRA[ch]) return EXTRA[ch];
      const c = ch.charCodeAt(0);
      if (ch === '\n' || (c >= 32 && c <= 126) || (c >= 161 && c <= 255)) return ch;
      return '?';
    }).join('');
  }
  const gbp = n => '£' + Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dmy = d => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';

  function wrap(font, size, text, maxW) {
    const out = [];
    clean(text).split('\n').forEach(par => {
      if (!par.trim()) { out.push(''); return; }
      let line = '';
      par.split(/\s+/).forEach(word => {
        const t = line ? line + ' ' + word : word;
        if (font.widthOfTextAtSize(t, size) <= maxW) line = t;
        else { if (line) out.push(line); line = word; }
      });
      if (line) out.push(line);
    });
    return out;
  }

  // q: {number, created_at, valid_until, vehicle, lines:[{description,qty,unit}], vat_rate, subtotal, vat, total, notes}
  // lead: {name, company, email}; settings: {company_name, legal_line}
  async function buildQuotePdf(q, lead, settings) {
    const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
    const doc = await PDFDocument.create();
    const reg = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const W = 595.28, H = 841.89, M = 48;
    const ink = rgb(0.106, 0.141, 0.2), mute = rgb(0.36, 0.4, 0.45), line = rgb(0.85, 0.84, 0.81), brick = rgb(0.93, 0.42, 0.3);
    let page, y;

    function footer(p) {
      const legal = wrap(reg, 7.5, settings.legal_line || '', W - 2 * M);
      let fy = 44 + (legal.length - 1) * 9;
      legal.forEach(l => { p.drawText(l, { x: M, y: fy, size: 7.5, font: reg, color: mute }); fy -= 9; });
    }
    function newPage() {
      page = doc.addPage([W, H]);
      footer(page);
      y = H - M;
    }
    function text(s, x, size, font, color, opts) {
      page.drawText(clean(s), Object.assign({ x, y, size, font: font || reg, color: color || ink }, opts || {}));
    }
    function rightText(s, xRight, size, font, color) {
      const t = clean(s);
      const w = (font || reg).widthOfTextAtSize(t, size);
      page.drawText(t, { x: xRight - w, y, size, font: font || reg, color: color || ink });
    }
    function rule() { page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: line }); }

    newPage();
    // header
    text(settings.company_name || 'RAAD Vans', M, 22, bold, ink);
    page.drawRectangle({ x: M, y: y - 8, width: 38, height: 3, color: brick });
    const topY = y;
    rightText('QUOTATION', W - M, 16, bold, ink);
    y -= 18; rightText('Number: ' + q.number, W - M, 10, reg, mute);
    y -= 13; rightText('Date: ' + dmy(q.created_at || new Date()), W - M, 10, reg, mute);
    if (q.valid_until) { y -= 13; rightText('Valid until: ' + dmy(q.valid_until), W - M, 10, reg, mute); }
    y = Math.min(y, topY - 30) - 26;

    // customer
    text('Prepared for', M, 9, bold, mute); y -= 14;
    [lead.name, lead.company, lead.email].filter(Boolean).forEach(l => { text(l, M, 11, reg, ink); y -= 14; });
    y -= 10;

    if (q.vehicle) {
      text('Vehicle', M, 9, bold, mute); y -= 14;
      wrap(bold, 12, q.vehicle, W - 2 * M).forEach(l => { text(l, M, 12, bold, ink); y -= 15; });
      y -= 8;
    }

    // table
    const cDesc = M, cQty = 350, cUnit = 440, cAmt = W - M;
    function head() {
      page.drawRectangle({ x: M - 4, y: y - 5, width: W - 2 * M + 8, height: 20, color: rgb(0.945, 0.935, 0.915) });
      text('Description', cDesc, 9, bold, mute);
      rightText('Qty', cQty + 20, 9, bold, mute);
      rightText('Unit price', cUnit + 30, 9, bold, mute);
      rightText('Amount', cAmt, 9, bold, mute);
      y -= 22;
    }
    head();
    (q.lines || []).forEach(l => {
      const desc = wrap(reg, 10.5, l.description || '', cQty - cDesc - 30);
      const need = Math.max(desc.length, 1) * 13 + 8;
      if (y - need < 150) { newPage(); head(); }
      const rowY = y;
      desc.forEach((d, i) => { page.drawText(d, { x: cDesc, y: rowY - i * 13, size: 10.5, font: reg, color: ink }); });
      const qty = Number(l.qty) || 0, unit = Number(l.unit) || 0;
      y = rowY; rightText(String(qty), cQty + 20, 10.5);
      y = rowY; rightText(gbp(unit), cUnit + 30, 10.5);
      y = rowY; rightText(gbp(qty * unit), cAmt, 10.5);
      y = rowY - Math.max(desc.length, 1) * 13 - 4;
      rule(); y -= 12;
    });

    // totals
    if (y < 190) newPage();
    y -= 4;
    const lab = cUnit - 20;
    page.drawText('Subtotal (excluding VAT)', { x: lab - 70, y, size: 10.5, font: reg, color: ink }); rightText(gbp(q.subtotal), cAmt, 10.5); y -= 16;
    page.drawText('VAT at ' + Number(q.vat_rate) + '%', { x: lab - 70, y, size: 10.5, font: reg, color: ink }); rightText(gbp(q.vat), cAmt, 10.5); y -= 6;
    page.drawLine({ start: { x: lab - 74, y }, end: { x: W - M, y }, thickness: 0.8, color: ink }); y -= 16;
    page.drawText('Total', { x: lab - 70, y, size: 13, font: bold, color: ink }); rightText(gbp(q.total), cAmt, 13, bold); y -= 30;

    // notes
    if (q.notes && q.notes.trim()) {
      text('Notes', M, 9, bold, mute); y -= 13;
      wrap(reg, 9.5, q.notes, W - 2 * M).forEach(l => {
        if (y < 90) { newPage(); }
        text(l, M, 9.5, reg, ink); y -= 12.5;
      });
    }
    return await doc.save();
  }

  function toBase64(bytes) {
    let bin = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(bin);
  }

  window.RaadPdf = { buildQuotePdf, toBase64, clean };
})();
