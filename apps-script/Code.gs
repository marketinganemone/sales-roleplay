/** @OnlyCurrentDoc  izin Google dibatasi ke spreadsheet ini saja */
// Tempel di Google Sheet: Extensions > Apps Script. Lihat README bagian "Google Sheets".
// Sheet "Sesi" = satu baris per sesi roleplay, sheet "Coaching" = ringkasan per sales.

const SESSION_HEADER = ['Waktu', 'Sales', 'Lead', 'Kesulitan', 'Skor', 'Hasil', 'Rapport', 'Gali kebutuhan',
  'Handling keberatan', 'Jebakan', 'Product knowledge', 'Closing', 'Komunikasi', 'Fokus latihan', 'Perbaikan', 'Data (JSON)'];
const COACHING_HEADER = ['Key', 'Sales', 'Diperbarui', 'Ringkasan', 'Data (JSON)'];
const CELL_LIMIT = 49000; // batas Google Sheets 50.000 karakter per sel

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty('SECRET');
    // Panggilan pertama setelah deploy membuat secret sekali saja; simpan hasilnya sebagai SHEETS_SECRET di server.
    if (req.action === 'init') {
      if (secret) return out({ ok: false, error: 'already initialized' });
      const s = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
      props.setProperty('SECRET', s);
      return out({ ok: true, secret: s });
    }
    if (!secret || req.secret !== secret) return out({ ok: false, error: 'unauthorized' });
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (req.action === 'list') return out(Object.assign({ ok: true }, list(ss)));
    if (req.action === 'addSession') { addSession(ss, req.data); return out({ ok: true }); }
    if (req.action === 'setCoaching') { setCoaching(ss, req.data); return out({ ok: true }); }
    return out({ ok: false, error: 'unknown action' });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sheet(ss, name, header) {
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(header); sh.setFrozenRows(1); }
  return sh;
}

// Teks dari pengguna yang diawali = + - @ akan dibaca Sheets sebagai rumus; paksa jadi teks.
function safe(v) {
  return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v;
}

function addSession(ss, r) {
  let json = JSON.stringify(r);
  if (json.length > CELL_LIMIT) {
    r.transcript = [{ role: 'lead', text: '(transkrip dipotong karena terlalu panjang)' }];
    json = JSON.stringify(r);
  }
  const ev = r.eval || {}, d = ev.dimensi || {};
  sheet(ss, 'Sesi', SESSION_HEADER).appendRow([
    new Date(r.createdAt), r.salesName, r.persona, r.difficulty, ev.skor, ev.hasil,
    d.rapport, d.discovery, d.objection, d.jebakan, d.product, d.closing, d.komunikasi,
    ev.fokus_latihan, (ev.perbaikan || []).map(function (p) { return '- ' + p.masalah; }).join('\n'), json
  ].map(safe));
}

function setCoaching(ss, c) {
  const sh = sheet(ss, 'Coaching', COACHING_HEADER);
  const row = [c.key, c.salesName, new Date(c.updatedAt), c.ringkasan, JSON.stringify(c)].map(safe);
  const keys = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (x) { return x[0]; }) : [];
  const i = keys.indexOf(c.key);
  if (i >= 0) sh.getRange(i + 2, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
}

function list(ss) {
  const sessions = [], coaching = {};
  const s = sheet(ss, 'Sesi', SESSION_HEADER);
  if (s.getLastRow() > 1) {
    s.getRange(2, SESSION_HEADER.length, s.getLastRow() - 1, 1).getValues().forEach(function (x) {
      try { sessions.push(JSON.parse(x[0])); } catch (e) { /* baris diedit manual, lewati */ }
    });
  }
  const c = sheet(ss, 'Coaching', COACHING_HEADER);
  if (c.getLastRow() > 1) {
    c.getRange(2, 1, c.getLastRow() - 1, COACHING_HEADER.length).getValues().forEach(function (x) {
      try { coaching[x[0]] = JSON.parse(x[4]); } catch (e) { /* lewati */ }
    });
  }
  return { sessions: sessions, coaching: coaching };
}
