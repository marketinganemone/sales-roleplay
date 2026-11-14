import { test } from "node:test";
import assert from "node:assert/strict";
import { weaknessProfile } from "./weakness.js";

const dims = (o) => ({ rapport: 4, discovery: 4, objection: 4, jebakan: 4, product: 4, closing: 4, komunikasi: 4, ...o });

test("weaknessProfile: null tanpa riwayat, hanya memakai sesi milik sales itu", () => {
  assert.equal(weaknessProfile([], "dewi"), null);
  assert.equal(weaknessProfile([{ salesKey: "budi", createdAt: 1, eval: { dimensi: dims() } }], "dewi"), null);
});

test("weaknessProfile: aspek terendah, jebakan gagal, kendala lemah, ketepatan label", () => {
  const s = [
    { salesKey: "dewi", createdAt: 2, eval: { dimensi: dims({ discovery: 2, closing: 2 }), label: { tepat: false },
      jebakan: [{ pertanyaan: "Pasti balik modal 6 bulan?", nilai: "terjebak" }, { pertanyaan: "Ada mitra tutup?", nilai: "lolos" }],
      kendala: [{ kendala: "Modal / biaya terlalu besar", tergali: true, penanganan: "buruk" }, { kendala: "Perlu diskusi pasangan", tergali: true, penanganan: "baik" }],
      perbaikan: [{ masalah: "Tidak ada next step" }], fokus_latihan: "Tutup dengan jadwal spesifik" } },
    { salesKey: "dewi", createdAt: 1, eval: { dimensi: dims({ discovery: 3, closing: 2, objection: 1 }), label: { tepat: true }, perbaikan: [{ masalah: "Tidak ada next step" }] } },
  ];
  const p = weaknessProfile(s, "dewi");
  assert.equal(p.jumlahSesi, 2);
  assert.deepEqual(p.lemah.map((l) => l.key), ["closing", "discovery", "objection"]);
  assert.equal(p.lemah[0].rata, 2);
  assert.deepEqual(p.jebakanGagal, ["Pasti balik modal 6 bulan?"]);
  assert.deepEqual(p.kendalaLemah, ["Modal / biaya terlalu besar"]);
  assert.deepEqual(p.masalah, ["Tidak ada next step"]);
  assert.equal(p.labelTepat, 50);
  assert.equal(p.fokus, "Tutup dengan jadwal spesifik");
});
