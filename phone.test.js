import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PhoneQuota, MAX_CHARS } from "./phone.js";

const NOW = Date.UTC(2026, 10, 12, 3, 0); // Rabu
const WEEK = 7 * 86_400_000;

test("kuota telepon: 1x seminggu, ulang dari SPV, reset minggu depan, tersimpan ke file", () => {
  const file = join(mkdtempSync(join(tmpdir(), "phone-")), "phone.json");
  const q = new PhoneQuota(file);
  assert.equal(q.status("dewi", NOW).left, 1);
  assert.ok(q.start("dewi", "Dewi", NOW));
  assert.equal(q.start("dewi", "Dewi", NOW), null, "kuota minggu ini habis");
  assert.equal(q.grant("budi", NOW), false, "belum pernah tes, tidak perlu ulang");
  assert.ok(q.grant("dewi", NOW));
  assert.ok(q.start("dewi", "Dewi", NOW + 3600_000), "ulang dari SPV");
  assert.equal(q.status("dewi", NOW).left, 0);
  assert.equal(q.status("dewi", NOW + WEEK).left, 1, "minggu baru");
  assert.deepEqual(new PhoneQuota(file).list(NOW), [{ key: "dewi", name: "Dewi", used: 2, extra: 1 }]);
});

test("batas karakter suara per panggilan dan token milik sales itu saja", () => {
  const q = new PhoneQuota(join(mkdtempSync(join(tmpdir(), "phone-")), "phone.json"));
  const t = q.start("dewi", "Dewi", NOW);
  assert.ok(q.charge(t, "dewi", MAX_CHARS - 10, NOW));
  assert.equal(q.charge(t, "dewi", 11, NOW), false, "lewat batas");
  assert.equal(q.charge(t, "budi", 1, NOW), false, "token sales lain");
  assert.equal(q.charge("palsu", "dewi", 1, NOW), false);
  assert.equal(q.charge(t, "dewi", 1, NOW + 2 * 3600_000), false, "kedaluwarsa");
});

import { voiceProfile, pickVoice } from "./phone.js";
test("karakter suara dari profil lead", () => {
  assert.deepEqual(voiceProfile({ panggilan: "Pak Hendra", latar: "Pemilik les kecil", gaya: "to the point, sibuk" }), { gender: "m", age: "middle_aged", speed: 1.08 });
  assert.deepEqual(voiceProfile({ panggilan: "Rina", latar: "24 tahun, baru lulus", gaya: "ragu-ragu" }), { gender: "f", age: "young", speed: 0.94 });
  assert.equal(voiceProfile({ panggilan: "Mbak Tika", gaya: "Pasif, jawab singkat." }).speed, 1, "singkat bukan berarti cepat");
  assert.equal(voiceProfile({ panggilan: "Kak Arta", latar: "Modal jelas, istri akan mengelola" }).gender, "m");
  assert.equal(voiceProfile({ panggilan: "Sari", latar: "Ibu rumah tangga, keputusan di suami" }).gender, "f");
  assert.equal(voiceProfile({ panggilan: "Dika", latar: "Baru lulus, berharap lowongan" }).gender, "m");
  assert.equal(voiceProfile({ panggilan: "Bu Maya", latar: "Pensiunan guru 58 tahun" }).age, "old");
  assert.equal(voiceProfile({ panggilan: "Sinta", kelamin: "L" }).gender, "m", "kolom kelamin menang");
});
test("pilih suara: sesuai gender dan usia, konsisten per lead, suara Indonesia diutamakan", () => {
  const v = (id, gender, age, extra = {}) => ({ voice_id: id, labels: { gender, age, ...extra } });
  const voices = [v("f1", "female", "young"), v("f2", "female", "middle_aged"), v("m1", "male", "middle_aged"), v("m2", "male", "young"), v("m3", "male", "old")];
  assert.equal(pickVoice(voices, { gender: "m", age: "old" }, "P1"), "m3");
  assert.equal(pickVoice(voices, { gender: "f", age: "old" }, "P1"), "f2", "tidak ada perempuan tua, pakai paruh baya");
  assert.equal(pickVoice(voices, { gender: "m", age: "young" }, "P9"), pickVoice(voices, { gender: "m", age: "young" }, "P9"));
  const indo = [...voices, v("id1", "female", "middle_aged", { language: "id" })];
  assert.equal(pickVoice(indo, { gender: "f", age: "young" }, "P1"), "id1");
  assert.equal(pickVoice(indo, { gender: "m", age: "old" }, "P1"), "m3", "belum ada suara Indonesia laki-laki");
  assert.equal(pickVoice([], { gender: "m", age: "old" }, "P1"), null);
});
