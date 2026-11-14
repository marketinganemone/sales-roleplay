// Laporan mingguan tim (minggu Senin–Minggu, waktu WIB) dari riwayat sesi yang sudah dinilai.
import { DIM_LABEL } from "./weakness.js";
const DIMS = Object.keys(DIM_LABEL);
const DAY = 86_400_000, WIB = 7 * 3_600_000;

export const keyOf = (n) => String(n).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sales";

// Senin 00:00 WIB untuk minggu yang memuat `now`, digeser `offset` minggu
export function weekStart(now, offset = 0) {
  const local = now + WIB, dow = (new Date(local).getUTCDay() + 6) % 7; // Senin = 0
  return local - (local % DAY) - dow * DAY - WIB + offset * 7 * DAY;
}

const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const top = (items, n) => Object.entries(items.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {}))
  .sort((a, b) => b[1] - a[1]).slice(0, n).map(([nama, jumlah]) => ({ nama, jumlah }));

export function weeklyReport(sessions, accounts, now, offset = 0) {
  const mulai = weekStart(now, offset), selesai = mulai + 7 * DAY, mulaiLalu = mulai - 7 * DAY;
  const done = (sessions || []).filter((s) => s?.eval?.dimensi && Number.isFinite(s.createdAt));
  const ini = done.filter((s) => s.createdAt >= mulai && s.createdAt < selesai);
  const lalu = done.filter((s) => s.createdAt >= mulaiLalu && s.createdAt < mulai);
  const skor = (s) => Number(s.eval.skor) || 0;

  const byKey = (list) => list.reduce((m, s) => ((m[s.salesKey] ||= []).push(s), m), {});
  const iniBy = byKey(ini), laluBy = byKey(lalu);
  const perSales = Object.entries(iniBy).map(([key, list]) => {
    const dimAvg = Object.fromEntries(DIMS.map((k) => [k, list.reduce((a, s) => a + (Number(s.eval.dimensi[k]) || 0), 0) / list.length]));
    const terlemah = [...DIMS].sort((a, b) => dimAvg[a] - dimAvg[b])[0];
    const labeled = list.filter((s) => s.eval.label);
    const rata = avg(list.map(skor)), rataLalu = avg((laluBy[key] || []).map(skor));
    return { nama: list[list.length - 1].salesName, sesi: list.length, rata, rataLalu, delta: rataLalu == null ? null : rata - rataLalu,
      telepon: avg(list.filter((s) => s.mode === "telepon").map(skor)),
      terlemah: DIM_LABEL[terlemah], labelTepat: labeled.length ? Math.round(labeled.filter((s) => s.eval.label.tepat).length / labeled.length * 100) : null };
  }).sort((a, b) => b.rata - a.rata);

  // Belum latihan minggu ini: akun aktif atau sales yang latihan minggu lalu, tapi tidak ada sesi minggu ini
  const kandidat = new Map();
  (accounts || []).filter((a) => a.active).forEach((a) => kandidat.set(keyOf(a.name), a.name));
  lalu.forEach((s) => kandidat.set(s.salesKey, s.salesName));
  const belumLatihan = [...kandidat].filter(([k]) => !iniBy[k]).map(([, nama]) => nama).sort();

  const dimTim = DIMS.map((k) => ({ label: DIM_LABEL[k], rata: ini.length ? Math.round(ini.reduce((a, s) => a + (Number(s.eval.dimensi[k]) || 0), 0) / ini.length * 10) / 10 : null }))
    .sort((a, b) => a.rata - b.rata);
  const progres = perSales.filter((p) => p.delta != null).sort((a, b) => b.delta - a.delta);

  return {
    mulai, selesai, totalSesi: ini.length, totalSesiLalu: lalu.length, salesAktif: perSales.length,
    rataTim: avg(ini.map(skor)), rataTimLalu: avg(lalu.map(skor)),
    palingProgres: progres.length && progres[0].delta > 0 ? progres[0] : null,
    perluPerhatian: perSales.length ? perSales[perSales.length - 1] : null,
    belumLatihan,
    aspekTerlemahTim: ini.length ? dimTim.slice(0, 2) : [],
    jebakanSeringGagal: top(ini.flatMap((s) => (s.eval.jebakan || []).filter((j) => j.nilai === "terjebak" || j.nilai === "kurang").map((j) => String(j.pertanyaan || "")).filter(Boolean)), 3),
    kendalaSeringLemah: top(ini.flatMap((s) => (s.eval.kendala || []).filter((k) => !k.tergali || k.penanganan === "buruk" || k.penanganan === "belum ditangani").map((k) => String(k.kendala || "")).filter(Boolean)), 3),
    perSales,
  };
}
