import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccountStore, verifyPassword } from "./accounts.js";

const store = () => new AccountStore(join(mkdtempSync(join(tmpdir(), "akun-")), "accounts.json"), ["sales", "spv"]);

test("buat akun: password tersimpan sebagai hash dan bisa dipakai login", () => {
  const s = store();
  const pw = s.create("Dewi Lestari", "dewi");
  assert.match(pw, /^[a-z2-9]{10}$/);
  assert.ok(s.check("dewi", pw));
  assert.equal(s.check("dewi", "salah"), null);
  assert.ok(!readFileSync(s.file, "utf8").includes(pw), "password tidak boleh tersimpan apa adanya");
  assert.deepEqual(new AccountStore(s.file).list().map((a) => a.name), ["Dewi Lestari"], "data bertahan setelah dibaca ulang");
});

test("validasi username, duplikat, dan nama yang dipakai akun env", () => {
  const s = store();
  s.create("Dewi", "dewi");
  assert.throws(() => s.create("Dewi 2", "dewi"), /sudah dipakai/);
  assert.throws(() => s.create("Tim", "sales"), /sudah dipakai/);
  assert.throws(() => s.create("X", "a b"), /Username/);
  assert.throws(() => s.create("", "budi"), /Nama/);
});

test("reset password dan nonaktifkan mengganti ver (sesi lama keluar)", () => {
  const s = store();
  const pw1 = s.create("Budi", "budi"), ver1 = s.find("budi").ver;
  const pw2 = s.reset("budi");
  assert.notEqual(s.find("budi").ver, ver1);
  assert.equal(s.check("budi", pw1), null);
  assert.ok(s.check("budi", pw2));
  s.setActive("budi", false);
  assert.equal(s.check("budi", pw2), null, "akun nonaktif tidak bisa login");
  assert.ok(verifyPassword(pw2, s.find("budi").salt, s.find("budi").hash));
});

import { assignLeads } from "./accounts.js";
test("lead dibagi bergiliran sesuai urutan akun aktif, urutan bisa digeser", () => {
  const s = store();
  s.create("Mr Risky", "risky"); s.create("Mr Ananta", "ananta"); s.create("Mr Andre", "andre");
  const ids = ["P01", "P02", "P03", "P04", "P05"];
  assert.deepEqual(assignLeads(ids, s.rotation()), { P01: "Mr Risky", P02: "Mr Ananta", P03: "Mr Andre", P04: "Mr Risky", P05: "Mr Ananta" });
  s.move("andre", -1);
  assert.deepEqual(s.rotation(), ["Mr Risky", "Mr Andre", "Mr Ananta"]);
  s.move("risky", -1); // sudah paling atas, tidak berubah
  assert.equal(s.rotation()[0], "Mr Risky");
  s.setActive("ananta", false);
  assert.deepEqual(assignLeads(ids, s.rotation()).P02, "Mr Andre", "akun nonaktif keluar dari giliran");
  assert.equal(assignLeads(ids, []), null, "tanpa akun: sistem ambil lead manual");
});
