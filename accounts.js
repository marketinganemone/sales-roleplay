// Akun pribadi tiap sales, dikelola SPV dari aplikasi. Disimpan di file JSON (password berupa hash scrypt).
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";

export const USERNAME_RE = /^[a-z0-9_-]{3,30}$/;

export function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  return { salt, hash: scryptSync(String(password), salt, 32).toString("hex") };
}
export function verifyPassword(password, salt, hash) {
  const got = scryptSync(String(password ?? ""), salt, 32), want = Buffer.from(hash, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}
// Password awal mudah diketik: tanpa huruf/angka yang mirip (0/O, 1/l/I)
export function newPassword(len = 10) {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  return [...randomBytes(len)].map((b) => chars[b % chars.length]).join("");
}

// Lead dari sheet dibagi bergiliran ke sales sesuai urutan: lead ke-1 untuk sales ke-1, ke-2 untuk sales ke-2, dst.
export function assignLeads(personaIds, names) {
  return names.length ? Object.fromEntries(personaIds.map((id, i) => [id, names[i % names.length]])) : null;
}

export class AccountStore {
  constructor(file, reserved = []) {
    this.file = file;
    this.reserved = new Set(reserved.filter(Boolean).map((u) => String(u).toLowerCase()));
    try { this.accounts = JSON.parse(readFileSync(file, "utf8")).accounts || []; } catch { this.accounts = []; }
  }
  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    // tulis ke file sementara lalu rename, supaya file tidak rusak kalau server mati di tengah penulisan
    writeFileSync(this.file + ".tmp", JSON.stringify({ accounts: this.accounts }, null, 2));
    renameSync(this.file + ".tmp", this.file);
  }
  find(username) { return this.accounts.find((a) => a.username === String(username || "").toLowerCase()); }
  list() { return this.accounts.map(({ username, name, active, createdAt }) => ({ username, name, active, createdAt })); }
  create(name, username) {
    name = String(name || "").trim(); username = String(username || "").trim().toLowerCase();
    if (!name || name.length > 40) throw Object.assign(new Error("Nama wajib diisi, maksimal 40 karakter"), { status: 400 });
    if (!USERNAME_RE.test(username)) throw Object.assign(new Error("Username 3–30 karakter: huruf kecil, angka, - atau _"), { status: 400 });
    if (this.reserved.has(username) || this.find(username)) throw Object.assign(new Error("Username sudah dipakai"), { status: 409 });
    const password = newPassword();
    this.accounts.push({ username, name, ...hashPassword(password), active: true, ver: randomBytes(4).toString("hex"), createdAt: Date.now() });
    this.save();
    return password;
  }
  reset(username) {
    const a = this.find(username);
    if (!a) throw Object.assign(new Error("Akun tidak ditemukan"), { status: 404 });
    const password = newPassword();
    Object.assign(a, hashPassword(password), { ver: randomBytes(4).toString("hex") }); // ver baru = semua sesi lama keluar
    this.save();
    return password;
  }
  // Geser akun satu langkah di urutan giliran (dir -1 = naik, 1 = turun)
  move(username, dir) {
    const i = this.accounts.findIndex((x) => x.username === String(username || "").toLowerCase()), j = i + (dir < 0 ? -1 : 1);
    if (i < 0) throw Object.assign(new Error("Akun tidak ditemukan"), { status: 404 });
    if (j < 0 || j >= this.accounts.length) return;
    [this.accounts[i], this.accounts[j]] = [this.accounts[j], this.accounts[i]];
    this.save();
  }
  rotation() { return this.accounts.filter((x) => x.active).map((x) => x.name); }
  setActive(username, active) {
    const a = this.find(username);
    if (!a) throw Object.assign(new Error("Akun tidak ditemukan"), { status: 404 });
    a.active = !!active;
    if (!a.active) a.ver = randomBytes(4).toString("hex");
    this.save();
  }
  check(username, password) {
    const a = this.find(username);
    return a && a.active && verifyPassword(password, a.salt, a.hash) ? a : null;
  }
}
