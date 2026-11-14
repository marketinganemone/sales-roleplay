import { test } from "node:test";
import assert from "node:assert/strict";
import { weekStart, weeklyReport } from "./weekly.js";

// Rabu 12 Nov 2026 10:00 WIB = 03:00 UTC
const NOW = Date.UTC(2026, 10, 12, 3, 0);
const MON = Date.UTC(2026, 10, 9, 17, 0) - 24 * 3600_000; // Senin 9 Nov 00:00 WIB = Minggu 8 Nov 17:00 UTC
const d = (o) => ({ rapport: 4, discovery: 4, objection: 4, jebakan: 4, product: 4, closing: 4, komunikasi: 4, ...o });
const sesi = (name, at, skor, dims, extra = {}) => ({ salesName: name, salesKey: name.toLowerCase(), createdAt: at, label: "Warm", eval: { skor, dimensi: d(dims), ...extra } });

test("weekStart: Senin 00:00 WIB, termasuk saat hari Minggu malam", () => {
  assert.equal(weekStart(NOW), MON);
  assert.equal(weekStart(NOW, -1), MON - 7 * 24 * 3600_000);
  assert.equal(weekStart(Date.UTC(2026, 10, 15, 16, 59)), MON, "Minggu 23:59 WIB masih minggu yang sama");
  assert.equal(weekStart(Date.UTC(2026, 10, 15, 17, 0)), MON + 7 * 24 * 3600_000, "Senin 00:00 WIB minggu baru");
});

test("weeklyReport: ringkasan, progres, belum latihan, kelemahan tim", () => {
  const H = 3600_000;
  const sessions = [
    sesi("Dewi", MON + 10 * H, 60, { discovery: 2 }, { jebakan: [{ pertanyaan: "Pasti balik modal?", nilai: "terjebak" }], kendala: [{ kendala: "Modal", tergali: false }] }),
    sesi("Dewi", MON + 30 * H, 70, { discovery: 3 }, { label: { tepat: true } }),
    { ...sesi("Budi", MON + 20 * H, 50, { closing: 2 }), mode: "telepon" },
    sesi("Dewi", MON - 48 * H, 50, {}),
    sesi("Budi", MON - 48 * H, 60, {}),
    sesi("Sari", MON - 30 * H, 70, {}),
  ];
  const r = weeklyReport(sessions, [{ name: "Andi", active: true }, { name: "Lama", active: false }], NOW);
  assert.equal(r.totalSesi, 3);
  assert.equal(r.totalSesiLalu, 3);
  assert.equal(r.salesAktif, 2);
  assert.equal(r.rataTim, 60);
  assert.equal(r.rataTimLalu, 60);
  assert.deepEqual(r.perSales.map((p) => [p.nama, p.sesi, p.rata, p.delta]), [["Dewi", 2, 65, 15], ["Budi", 1, 50, -10]]);
  assert.equal(r.palingProgres.nama, "Dewi");
  assert.equal(r.perluPerhatian.nama, "Budi");
  assert.deepEqual(r.belumLatihan, ["Andi", "Sari"], "akun nonaktif tidak ikut");
  assert.equal(r.aspekTerlemahTim[0].label, "Probing");
  assert.deepEqual(r.jebakanSeringGagal, [{ nama: "Pasti balik modal?", jumlah: 1 }]);
  assert.deepEqual(r.kendalaSeringLemah, [{ nama: "Modal", jumlah: 1 }]);
  assert.equal(r.perSales[0].labelTepat, 100);
  assert.deepEqual(r.perSales.map((p) => p.telepon), [null, 50], "skor tes telepon minggu ini");
});

test("weeklyReport: minggu tanpa sesi tidak error", () => {
  const r = weeklyReport([], [], NOW);
  assert.equal(r.totalSesi, 0);
  assert.equal(r.rataTim, null);
  assert.equal(r.palingProgres, null);
  assert.deepEqual(r.aspekTerlemahTim, []);
});
