// Koreksi SPV atas penilaian AI: diterapkan ke sesi (report & latihan adaptif) dan jadi contoh kalibrasi untuk coach.
import { DIM_LABEL } from "./weakness.js";
const DIMS = Object.keys(DIM_LABEL);

// Skor total = rata-rata 7 dimensi (1–5) jadi 0–100, sama dengan totalScore di halaman
export function totalScore(d) {
  const v = DIMS.map((k) => Math.min(5, Math.max(1, Number(d?.[k]) || 1)));
  return Math.round((v.reduce((a, b) => a + b, 0) / v.length - 1) / 4 * 100);
}
export const sessionKey = (s) => `${s.salesKey}-${s.createdAt}`;

// Validasi input dari SPV; null kalau tidak valid
export function validCorrection(b) {
  if (!b || typeof b.sessionKey !== "string" || b.sessionKey.length > 120) return null;
  const dimensi = {};
  for (const k of DIMS) { const v = Number(b.dimensi?.[k]); if (!Number.isInteger(v) || v < 1 || v > 5) return null; dimensi[k] = v; }
  const labelBenar = typeof b.labelBenar === "string" ? b.labelBenar.trim().slice(0, 30) : "";
  const catatan = typeof b.catatan === "string" ? b.catatan.trim().slice(0, 500) : "";
  return { sessionKey: b.sessionKey, dimensi, labelBenar, catatan };
}

export function withCorrections(sessions, corrections) {
  return (sessions || []).map((s) => {
    const key = sessionKey(s), c = corrections[key];
    if (!c || !s.eval) return { ...s, key };
    const label = c.labelBenar ? { ...s.eval.label, benar: c.labelBenar, tepat: c.labelBenar === s.label } : s.eval.label;
    return { ...s, key, eval: { ...s.eval, dimensi: c.dimensi, skor: totalScore(c.dimensi), label,
      ai: { dimensi: s.eval.dimensi, skor: s.eval.skor ?? totalScore(s.eval.dimensi), label: s.eval.label },
      koreksi: { catatan: c.catatan, at: c.at } } };
  });
}

// Ringkasan koreksi terbaru tanpa nama sales, untuk dimasukkan ke prompt penilaian
export function calibrationList(corrections, n = 5) {
  return Object.values(corrections).sort((a, b) => b.at - a.at).slice(0, n).map((c) => ({
    persona: c.persona || "",
    perubahan: DIMS.filter((k) => c.ai?.dimensi && Number(c.ai.dimensi[k]) !== c.dimensi[k])
      .map((k) => ({ aspek: DIM_LABEL[k], ai: Number(c.ai.dimensi[k]) || null, spv: c.dimensi[k] })),
    label: c.labelBenar && c.labelBenar !== c.ai?.label?.benar ? { ai: c.ai?.label?.benar || "", spv: c.labelBenar } : null,
    catatan: c.catatan,
  })).filter((c) => c.perubahan.length || c.label || c.catatan);
}
