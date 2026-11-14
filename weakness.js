// Profil kelemahan satu sales dari riwayat penilaiannya, dipakai supaya lead roleplay menguji celah itu.
export const DIM_LABEL = {
  rapport: "Empati & validasi", discovery: "Probing", objection: "Handling objection", jebakan: "Pertanyaan jebakan",
  product: "Product knowledge", closing: "Next step & komitmen", komunikasi: "Gaya komunikasi",
};
const DIMS = Object.keys(DIM_LABEL);
const uniq = (arr, n) => [...new Set(arr.map((x) => String(x || "").trim()).filter(Boolean))].slice(0, n);

export function weaknessProfile(sessions, salesKey, maxSessions = 10) {
  const list = (sessions || []).filter((s) => s?.salesKey === salesKey && s.eval?.dimensi)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, maxSessions);
  if (!list.length) return null;
  const avg = Object.fromEntries(DIMS.map((k) => [k, list.reduce((a, s) => a + (Number(s.eval.dimensi[k]) || 0), 0) / list.length]));
  // Selalu ada target: dua aspek terendah, ditambah aspek ketiga kalau rata-ratanya di bawah 3
  const sorted = [...DIMS].sort((a, b) => avg[a] - avg[b]);
  const lemah = sorted.filter((k, i) => i < 2 || (i === 2 && avg[k] < 3)).map((k) => ({ key: k, label: DIM_LABEL[k], rata: Math.round(avg[k] * 10) / 10 }));
  const labeled = list.filter((s) => s.eval.label);
  return {
    jumlahSesi: list.length,
    lemah,
    jebakanGagal: uniq(list.flatMap((s) => (s.eval.jebakan || []).filter((j) => j.nilai === "terjebak" || j.nilai === "kurang").map((j) => j.pertanyaan)), 4),
    kendalaLemah: uniq(list.flatMap((s) => (s.eval.kendala || []).filter((k) => !k.tergali || k.penanganan === "buruk" || k.penanganan === "belum ditangani").map((k) => k.kendala)), 4),
    masalah: uniq(list.flatMap((s) => (s.eval.perbaikan || []).map((p) => p.masalah)), 4),
    labelTepat: labeled.length ? Math.round(labeled.filter((s) => s.eval.label.tepat).length / labeled.length * 100) : null,
    fokus: String(list[0].eval.fokus_latihan || ""),
  };
}
