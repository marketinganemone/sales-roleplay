import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, expandCaseRefs, buildKnowledge } from "./knowledge.js";

test("parseCsv: kutip, koma, kutip ganda, dan baris baru di dalam field", () => {
  const rows = parseCsv('a,b\r\n"x, y","say ""hi""\nbaris2"\n');
  assert.deepEqual(rows, [["a", "b"], ["x, y", 'say "hi"\nbaris2']]);
});

test("expandCaseRefs: rentang s.d. dan daftar koma", () => {
  assert.deepEqual(expandCaseRefs("KL-19, KL-31 s.d. KL-33"), ["KL-19", "KL-31", "KL-32", "KL-33"]);
  assert.deepEqual(expandCaseRefs(""), []);
});

test("buildKnowledge: persona berhenti di baris kosong, rubrik dibaca setelah header Aspek", () => {
  const k = buildKnowledge({
    kendala: [["ID", "Kategori Kendala", "Strategi handling"], ["K01", "Modal", "Validasi dulu"]],
    kasus: [["ID Kasus", "Pelajaran untuk agent"], ["KL-01", "Gali budget"]],
    persona: [
      ["ID Persona", "Nama persona (fiktif)", "Kategori utama", "Kasus rujukan"],
      ["P01", "Rina, lulusan baru", "K01", "KL-01"],
      [],
      ["RUBRIK"],
      ["Aspek", "Deskripsi", "Skor 1", "Skor 3", "Skor 5"],
      ["Probing", "Menggali", "Tidak", "1", "2+"],
    ],
  });
  assert.equal(k.personas.length, 1);
  assert.equal(k.personas[0].nama, "Rina, lulusan baru");
  assert.deepEqual(k.personas[0].kasusRujukan, ["KL-01"]);
  assert.equal(k.kendala[0].strategi, "Validasi dulu");
  assert.equal(k.kasus[0].pelajaran, "Gali budget");
  assert.deepEqual(k.rubrik, [{ aspek: "Probing", deskripsi: "Menggali", skor1: "Tidak", skor3: "1", skor5: "2+" }]);
});

test("buildKnowledge: tab jebakan & fakta opsional, status terverifikasi dikenali", () => {
  const base = { kendala: [["ID"]], kasus: [["ID Kasus"]], persona: [["ID Persona"]] };
  assert.deepEqual(buildKnowledge(base).jebakan, []);
  const k = buildKnowledge({ ...base,
    jebakan: [["ID", "Pertanyaan jebakan", "Yang diuji", "Arah jawaban yang benar (DRAFT)", "Jangan dilakukan"], ["J01", "Pasti balik modal?", "ROI", "Beri rentang", "Menjamin"], ["", "", "", "", ""]],
    fakta: [["Fakta", "Nilai / penjelasan", "Status (Terverifikasi / Perlu dicek SPV)", "Sumber"], ["Royalty", "5%", "Terverifikasi", "-"], ["BEP", "6-8 bln", "Perlu dicek SPV", "-"]] });
  assert.deepEqual(k.jebakan, [{ pertanyaan: "Pasti balik modal?", diuji: "ROI", arah: "Beri rentang", hindari: "Menjamin" }]);
  assert.deepEqual(k.fakta.map((f) => [f.fakta, f.terverifikasi]), [["Royalty", true], ["BEP", false]]);
});
