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
