// Tes telepon mingguan: 1x per sales per minggu (Senin–Minggu WIB) + ulang dari SPV, dengan batas karakter suara per panggilan
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { weekStart } from "./weekly.js";

export const PER_WEEK = 1;
export const MAX_CHARS = 6000; // kredit ElevenLabs maksimal per panggilan (~2x sesi normal)
const CALL_MS = 60 * 60_000;

// Karakter suara lead dari profilnya: jenis kelamin, usia, dan tempo bicara
// shortcut: jenis kelamin ditebak dari panggilan, latar, dan daftar nama umum; tambah kolom jenis kelamin di sheet Persona kalau sering salah
const MALE_NAMES = /^(dika|budi|andi|rizky|agus|dimas|fajar|joko|wayan|dedy|dedi|hendra|arif|bayu|eko|rudi|yoga|reza|adit|fikri|ilham|anton|hadi|irfan|teguh|wahyu|yusuf|doni|dani|gilang|rian|ryan)\b/i;
export function voiceProfile(p) {
  const pang = String(p.panggilan || ""), latar = String(p.latar || ""), gaya = String(p.gaya || ""), kel = String(p.kelamin || "");
  const gender = /^l/i.test(kel) ? "m" : /^p/i.test(kel) ? "f"
    : /^(pak|bapak|mas|om|bang|koh|kang|aa)\b/i.test(pang) ? "m" : /^(bu|ibu|mbak|teh|cik|tante|neng)\b/i.test(pang) ? "f"
    // "istri akan mengelola" berarti lead laki-laki; "keputusan di suami" berarti lead perempuan
    : /\b(pria|laki-laki|bapak|istri)\b/i.test(latar) && !/\b(ibu|wanita|perempuan|suami)\b/i.test(latar) ? "m"
    : MALE_NAMES.test(pang) ? "m" : "f";
  const umur = Number(latar.match(/(\d{2})\s*(?:tahun|th)\b/i)?.[1]);
  const age = umur ? (umur < 30 ? "young" : umur >= 55 ? "old" : "middle_aged")
    : /pensiun|kakek|nenek|lansia/i.test(latar) ? "old"
    : /baru lulus|mahasiswa|fresh ?grad|lulusan baru|anak muda/i.test(latar) || /^(mas|mbak|kak|dek|neng)\b/i.test(pang) ? "young" : "middle_aged";
  const speed = /cepat|sibuk|tidak sabar|gak sabar|to the point|buru|efisien|basa-basi/i.test(gaya) ? 1.08 : /pelan|hati-hati|ragu|teliti|santai|lambat/i.test(gaya) ? 0.94 : 1;
  return { gender, age, speed };
}
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
// Suara berbahasa Indonesia di akun (dari Voice Library) diutamakan; lead yang sama selalu dapat suara yang sama
export function pickVoice(voices, { gender, age }, seed) {
  const g = gender === "m" ? "male" : "female";
  const indo = voices.filter((v) => v.labels?.language === "id" || /indones/i.test(v.labels?.accent || ""));
  const pool = indo.some((v) => v.labels?.gender === g) ? indo : voices;
  const sameG = pool.filter((v) => v.labels?.gender === g);
  const ages = age === "old" ? ["old", "middle_aged"] : age === "young" ? ["young", "middle_aged"] : ["middle_aged", "young"];
  const list = ages.map((a) => sameG.filter((v) => v.labels?.age === a)).find((l) => l.length) || sameG;
  return list.length ? list[hash(seed) % list.length].voice_id : null;
}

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
