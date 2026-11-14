// Database pengetahuan agent: dibaca langsung dari Google Sheet "DB Kendala Leads Anemone"
// (link sharing "siapa saja yang punya link bisa melihat"), lewat ekspor CSV per tab.

// gid tiap tab tetap sama walau tab diganti nama; ganti di sini kalau tab dihapus lalu dibuat ulang.
const TABS = { kendala: "1970990731", kasus: "1434960570", persona: "836920401" };
// Tab tambahan: kalau dihapus atau gagal dibaca, aplikasi tetap jalan memakai bawaan di halaman
const OPTIONAL_TABS = { jebakan: "936403792", fakta: "1929462601" };

// CSV sesuai RFC 4180: field boleh dikutip, berisi koma, kutip ganda ("") dan baris baru.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// Ambil kolom berdasarkan judul header (bukan posisi) supaya kolom boleh digeser di sheet.
function byHeader(header, row, name) {
  const i = header.findIndex((h) => h.trim().toLowerCase().startsWith(name.toLowerCase()));
  return i < 0 ? "" : (row[i] || "").trim();
}

// "KL-31 s.d. KL-35, KL-02" -> ["KL-31",...,"KL-35","KL-02"]
export function expandCaseRefs(s) {
  const out = [];
  for (const part of (s || "").split(",")) {
    const m = part.match(/KL-(\d+)\s*(?:s\.?d\.?|-|–)\s*KL-(\d+)/i);
    if (m) for (let n = +m[1]; n <= +m[2]; n++) out.push("KL-" + String(n).padStart(2, "0"));
    else { const one = part.match(/KL-\d+/i); if (one) out.push(one[0].toUpperCase()); }
  }
  return out;
}

export function buildKnowledge({ kendala, kasus, persona, jebakan = [], fakta = [] }) {
  const [kh, ...kr] = kendala;
  const [ch, ...cr] = kasus;
  const [ph, ...pr] = persona;

  const kendalaList = kr.filter((r) => /^K\d+/.test(r[0] || "")).map((r) => ({
    id: r[0].trim(),
    kategori: byHeader(kh, r, "Kategori Kendala"),
    definisi: byHeader(kh, r, "Definisi"),
    sinyal: byHeader(kh, r, "Sinyal ucapan"),
    tahap: byHeader(kh, r, "Tahap funnel"),
    recoverability: byHeader(kh, r, "Recoverability"),
    strategi: byHeader(kh, r, "Strategi handling"),
    contohRespons: byHeader(kh, r, "Contoh respons ideal"),
    probing: byHeader(kh, r, "Pertanyaan probing"),
    nextStep: byHeader(kh, r, "Next step"),
  }));

  const kasusList = cr.filter((r) => /^KL-\d+/.test(r[0] || "")).map((r) => ({
    id: r[0].trim(),
    profil: byHeader(ch, r, "Profil singkat"),
    kategoriId: byHeader(ch, r, "ID Kategori"),
    tahap: byHeader(ch, r, "Tahap funnel"),
    ucapan: byHeader(ch, r, "Ucapan"),
    respons: byHeader(ch, r, "Respons sales"),
    hasil: byHeader(ch, r, "Hasil"),
    pelajaran: byHeader(ch, r, "Pelajaran"),
  }));

  // Tab persona berisi tabel persona, baris kosong, lalu tabel rubrik (header "Aspek").
  const personaList = [];
  let i = 0;
  for (; i < pr.length && /^P\d+/.test(pr[i][0] || ""); i++) {
    const r = pr[i];
    personaList.push({
      id: r[0].trim(),
      nama: byHeader(ph, r, "Nama persona"),
      kategoriId: byHeader(ph, r, "Kategori utama"),
      latar: byHeader(ph, r, "Latar belakang"),
      gaya: byHeader(ph, r, "Gaya komunikasi"),
      kendalaUcap: byHeader(ph, r, "Kendala yang diucapkan"),
      kendalaTersembunyi: byHeader(ph, r, "Kendala tersembunyi"),
      pemicuTerbuka: byHeader(ph, r, "Hal yang membuat lead terbuka"),
      pemicuTertutup: byHeader(ph, r, "Hal yang membuat lead menutup"),
      kalimatPembuka: byHeader(ph, r, "Kalimat pembuka"),
      level: byHeader(ph, r, "Level kesulitan"),
      kriteriaSukses: byHeader(ph, r, "Kriteria sukses"),
      kasusRujukan: expandCaseRefs(byHeader(ph, r, "Kasus rujukan")),
    });
  }
  const rubrik = [];
  const start = pr.findIndex((r) => (r[0] || "").trim().toLowerCase() === "aspek");
  if (start >= 0) {
    for (const r of pr.slice(start + 1)) {
      if (!(r[0] || "").trim()) break;
      rubrik.push({ aspek: r[0].trim(), deskripsi: (r[1] || "").trim(), skor1: (r[2] || "").trim(), skor3: (r[3] || "").trim(), skor5: (r[4] || "").trim() });
    }
  }
  const [jh, ...jr] = jebakan, [fh, ...fr] = fakta;
  const jebakanList = jh ? jr.map((r) => ({
    pertanyaan: byHeader(jh, r, "Pertanyaan jebakan"), diuji: byHeader(jh, r, "Yang diuji"),
    arah: byHeader(jh, r, "Arah jawaban"), hindari: byHeader(jh, r, "Jangan dilakukan"),
  })).filter((j) => j.pertanyaan) : [];
  const faktaList = fh ? fr.map((r) => {
    const status = byHeader(fh, r, "Status");
    return { fakta: byHeader(fh, r, "Fakta"), nilai: byHeader(fh, r, "Nilai"), status, terverifikasi: /^terverifikasi/i.test(status) };
  }).filter((f) => f.fakta) : [];
  return { personas: personaList, kendala: kendalaList, kasus: kasusList, rubrik, jebakan: jebakanList, fakta: faktaList };
}

async function fetchTab(sheetId, name, gid) {
  const r = await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`);
  const type = r.headers.get("content-type") || "";
  // Sheet yang tidak dibagikan mengembalikan halaman login HTML, bukan CSV
  if (!r.ok || !type.includes("text/csv")) throw new Error(`Tab ${name} tidak bisa dibaca (${r.status}). Pastikan sheet dibagikan "siapa saja yang punya link".`);
  return parseCsv(await r.text());
}

export async function fetchKnowledge(sheetId) {
  const optional = Object.entries(OPTIONAL_TABS).map(async ([name, gid]) => [name, await fetchTab(sheetId, name, gid).catch(() => [])]);
  const entries = await Promise.all([...optional, ...Object.entries(TABS).map(async ([name, gid]) => {
    return [name, await fetchTab(sheetId, name, gid)];
  })]);
  const k = buildKnowledge(Object.fromEntries(entries));
  if (!k.personas.length || !k.kendala.length) throw new Error("Sheet pengetahuan terbaca tapi persona/kendala kosong. Cek nama kolom header.");
  return k;
}
