// Tes telepon mingguan: 1x per sales per minggu (Senin–Minggu WIB) + ulang dari SPV, dengan batas karakter suara per panggilan
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { weekStart } from "./weekly.js";

export const PER_WEEK = 1;
export const MAX_CHARS = 6000; // kredit ElevenLabs maksimal per panggilan (~2x sesi normal)
const CALL_MS = 60 * 60_000;

export class PhoneQuota {
  constructor(file) {
    this.file = file;
    this.calls = new Map(); // token -> { key, chars, exp }
    try { this.usage = JSON.parse(readFileSync(file, "utf8")); } catch { this.usage = {}; }
  }
  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file + ".tmp", JSON.stringify(this.usage));
    renameSync(this.file + ".tmp", this.file);
  }
  week(now) { return this.usage[weekStart(now)] ||= {}; }
  status(key, now) {
    const u = this.week(now)[key] || { used: 0, extra: 0 };
    return { used: u.used, left: Math.max(0, PER_WEEK + u.extra - u.used) };
  }
  // Kuota dipotong saat panggilan dimulai, jadi tes yang gagal di tengah butuh "ulang" dari SPV
  start(key, name, now) {
    if (this.status(key, now).left <= 0) return null;
    const w = this.week(now), u = (w[key] ||= { used: 0, extra: 0, name });
    u.used++; u.name = name; this.save();
    const token = randomBytes(18).toString("base64url");
    this.calls.set(token, { key, chars: 0, exp: now + CALL_MS });
    return token;
  }
  grant(key, now) {
    const u = this.week(now)[key];
    if (!u) return false;
    u.extra++; this.save();
    return true;
  }
  // Teks yang boleh dibacakan untuk token ini; false kalau token tidak valid atau batas karakter habis
  charge(token, key, n, now) {
    const c = this.calls.get(token);
    if (!c || c.key !== key || c.exp < now || c.chars + n > MAX_CHARS) return false;
    c.chars += n;
    return true;
  }
  list(now) { return Object.entries(this.week(now)).map(([key, u]) => ({ key, name: u.name, used: u.used, extra: u.extra })); }
}
