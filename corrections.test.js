import { test } from "node:test";
import assert from "node:assert/strict";
import { totalScore, validCorrection, withCorrections, calibrationList, sessionKey } from "./corrections.js";

const d = (o) => ({ rapport: 4, discovery: 4, objection: 4, jebakan: 4, product: 4, closing: 4, komunikasi: 4, ...o });

test("totalScore sama dengan rumus di halaman", () => {
  assert.equal(totalScore(d({ rapport: 5, discovery: 5, objection: 5, jebakan: 5, product: 5, closing: 5, komunikasi: 5 })), 100);
  assert.equal(totalScore({}), 0);
});

test("validCorrection menolak skor di luar 1–5 dan memotong teks", () => {
  assert.equal(validCorrection({ sessionKey: "a-1", dimensi: d({ discovery: 6 }) }), null);
  assert.equal(validCorrection({ sessionKey: "a-1", dimensi: d({ discovery: 2.5 }) }), null);
  const c = validCorrection({ sessionKey: "a-1", dimensi: d({ discovery: 2 }), labelBenar: " Nurture ", catatan: "x".repeat(600) });
  assert.equal(c.labelBenar, "Nurture");
  assert.equal(c.catatan.length, 500);
});

test("withCorrections menimpa skor & label, menyimpan nilai AI", () => {
  const s = { salesKey: "dewi", createdAt: 5, label: "Warm", eval: { dimensi: d(), skor: 75, label: { benar: "Warm", tepat: true } } };
  const corr = { [sessionKey(s)]: { dimensi: d({ discovery: 2 }), labelBenar: "Nurture", catatan: "Belum gali budget", at: 9 } };
  const [x] = withCorrections([s, { salesKey: "budi", createdAt: 1, eval: { dimensi: d() } }], corr);
  assert.equal(x.key, "dewi-5");
  assert.equal(x.eval.dimensi.discovery, 2);
  assert.equal(x.eval.skor, totalScore(d({ discovery: 2 })));
  assert.deepEqual(x.eval.label, { benar: "Nurture", tepat: false });
  assert.equal(x.eval.ai.skor, 75);
  assert.equal(x.eval.koreksi.catatan, "Belum gali budget");
  assert.equal(s.eval.dimensi.discovery, 4, "data asli tidak diubah");
});

test("calibrationList hanya memuat perubahan, terbaru dulu, tanpa nama sales", () => {
  const corr = {
    a: { persona: "Rina", dimensi: d({ discovery: 2 }), labelBenar: "Nurture", catatan: "x", at: 1, ai: { dimensi: d(), label: { benar: "Warm" } } },
    b: { persona: "Bu Sari", dimensi: d(), labelBenar: "", catatan: "", at: 2, ai: { dimensi: d(), label: { benar: "Warm" } } },
  };
  const list = calibrationList(corr);
  assert.equal(list.length, 1, "koreksi tanpa perubahan dibuang");
  assert.deepEqual(list[0].perubahan, [{ aspek: "Probing", ai: 4, spv: 2 }]);
  assert.deepEqual(list[0].label, { ai: "Warm", spv: "Nurture" });
  assert.ok(!JSON.stringify(list).includes("salesName"));
});
