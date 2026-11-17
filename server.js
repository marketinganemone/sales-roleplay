// Server latihan roleplay sales: menyajikan halaman, meneruskan chat ke Claude API,
// dan menyimpan/membaca report di Google Sheets (lewat Apps Script web app).
import http from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { timingSafeEqual, createHmac, randomBytes } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { fetchKnowledge } from "./knowledge.js";
import { weaknessProfile } from "./weakness.js";
import { AccountStore, assignLeads } from "./accounts.js";
import { weeklyReport, keyOf } from "./weekly.js";
import { PhoneQuota, voiceProfile, pickVoice } from "./phone.js";
import { totalScore, sessionKey, validCorrection, withCorrections, calibrationList } from "./corrections.js";

const { PORT = "3000", TEAM_USER, TEAM_PASS, SPV_USER, SPV_PASS, SESSION_SECRET, SHEETS_URL, SHEETS_SECRET, KNOWLEDGE_SHEET_ID,
  ELEVENLABS_API_KEY, ELEVENLABS_MODEL = "eleven_flash_v2_5",
  // Cadangan kalau daftar suara akun gagal dibaca (Sarah, Brian)
  ELEVENLABS_VOICE_F = "EXAVITQu4vr4xnSDxMaL", ELEVENLABS_VOICE_M = "nPczCjzI2devNBz1zQrb" } = process.env;
const MODEL = "claude-opus-5-5";
const client = new Anthropic(); // membaca ANTHROPIC_API_KEY dari environment
const INDEX = await readFile(new URL("./public/index.html", import.meta.url));
const LOGIN = await readFile(new URL("./public/login.html", import.meta.url));

// Login lewat halaman /login. Sesi disimpan di cookie bertanda tangan HMAC (tanpa database).
// Ada dua jenis akun: akun dari .env (SPV dan akun tim bersama) dan akun pribadi tiap sales yang dibuat SPV.
const ENV_ACCOUNTS = [[TEAM_USER, TEAM_PASS, "sales"], [SPV_USER, SPV_PASS, "spv"]].filter(([u, p]) => u && p);
const DATA_DIR = process.env.DATA_DIR || fileURLToPath(new URL("./data/", import.meta.url));
const store = new AccountStore(join(DATA_DIR, "accounts.json"), [TEAM_USER, SPV_USER]);

// Koreksi SPV atas penilaian AI, disimpan di file (Sheets tidak diubah); key = salesKey-createdAt
const CORR_FILE = join(DATA_DIR, "corrections.json");
const phone = new PhoneQuota(join(DATA_DIR, "phone.json"));
// Daftar suara akun ElevenLabs (termasuk yang ditambahkan dari Voice Library), disimpan 1 jam
let voices = [], voicesAt = 0;
async function getVoices() {
  if (Date.now() - voicesAt < 3600_000) return voices;
  try {
    const r = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": ELEVENLABS_API_KEY } });
    if (r.ok) voices = (await r.json()).voices || [];
  } catch (err) { console.error("Daftar suara gagal dibaca:", err.message); }
  voicesAt = Date.now();
  return voices;
}
let corrections = {};
try { corrections = JSON.parse(readFileSync(CORR_FILE, "utf8")); } catch { /* belum ada koreksi */ }
function saveCorrections() {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(CORR_FILE + ".tmp", JSON.stringify(corrections));
  renameSync(CORR_FILE + ".tmp", CORR_FILE); // rename supaya file tidak rusak kalau server mati saat menulis
}
// shortcut: tanpa SESSION_SECRET kunci dibuat acak saat start, jadi semua orang harus login ulang tiap restart; setel SESSION_SECRET di .env
// Kunci ikut memuat password akun .env, jadi menggantinya mengeluarkan semua sesi lama. Akun pribadi memakai "ver" per akun.
const SIGN_KEY = `${SESSION_SECRET || randomBytes(32).toString("hex")}|${TEAM_PASS}|${SPV_PASS}`;
const SESSION_MS = 7 * 24 * 3600_000;
const safeEqual = (a, b) => { const x = Buffer.from(String(a ?? "")), y = Buffer.from(String(b ?? "")); return x.length === y.length && timingSafeEqual(x, y); };
const sign = (v) => createHmac("sha256", SIGN_KEY).update(v).digest("base64url");
const b64 = (s) => Buffer.from(String(s)).toString("base64url");
const unb64 = (s) => Buffer.from(String(s), "base64url").toString();

function checkLogin(user, pass) {
  for (const [u, p, role] of ENV_ACCOUNTS) if (safeEqual(user, u) && safeEqual(pass, p)) return { role, username: u, name: null, personal: false, ver: "env" };
  const a = store.check(user, pass);
  return a ? { role: "sales", username: a.username, name: a.name, personal: true, ver: a.ver } : null;
}
function sessionCookie(req, who) {
  const v = `${who.role}.${b64(who.username)}.${who.ver}.${Date.now() + SESSION_MS}`;
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `sid=${v}.${sign(v)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${secure}`;
}
// Tanpa akun sama sekali (mis. saat coba di laptop) aplikasi terbuka dengan akses SPV.
function whoOf(req) {
  if (!ENV_ACCOUNTS.length && !store.accounts.length) return { role: "spv", username: "lokal", name: null, personal: false };
  const m = (req.headers.cookie || "").match(/(?:^|;\s*)sid=([^;]+)/);
  if (!m) return null;
  const [role, u64, ver, exp, sig] = m[1].split(".");
  if (!sig || !safeEqual(sig, sign(`${role}.${u64}.${ver}.${exp}`)) || Date.now() > Number(exp)) return null;
  const username = unb64(u64);
  if (ver === "env") return ENV_ACCOUNTS.some(([u, , r]) => u === username && r === role) ? { role, username, name: null, personal: false } : null;
  // Akun pribadi: harus masih aktif dan password belum direset sejak login
  const a = store.find(username);
  return a && a.active && a.ver === ver && role === "sales" ? { role, username, name: a.name, personal: true } : null;
}
// Akun pribadi selalu memakai nama akunnya; akun bersama memakai nama yang diketik
const nameFor = (who, given) => (who?.personal ? who.name : given);

// Batasi tebak password: maksimal 10 gagal per IP per 15 menit.
const attempts = new Map();
const clientIp = (req) => (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress;
function blocked(ip) { const a = attempts.get(ip); return a && a.n >= 10 && Date.now() < a.until; }
function failedLogin(ip) {
  const a = attempts.get(ip), now = Date.now();
  if (!a || now > a.until) attempts.set(ip, { n: 1, until: now + 15 * 60_000 }); else a.n++;
}

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readBody(req, limit = 1_000_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("Body terlalu besar"), { status: 413 });
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString() || "{}"); }
  catch { throw Object.assign(new Error("JSON tidak valid"), { status: 400 }); }
}

function validMessages(m) {
  return Array.isArray(m) && m.length > 0 && m.length <= 120 &&
    m.every((x) => (x?.role === "user" || x?.role === "assistant") && typeof x.content === "string" && x.content.length > 0) &&
    m.at(-1).role === "user" && JSON.stringify(m).length <= 150_000;
}

// effort low untuk chat roleplay dan bikin lead acak (cepat), high untuk penilaian (teliti)
function claudeParams(messages, effort) {
  return {
    model: MODEL,
    max_tokens: effort === "high" ? 16000 : 4000,
    output_config: { effort },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // kalau model menolak, API otomatis mencoba model cadangan
    messages,
  };
}

function claudeError(res, err) {
  console.error("Claude API error:", err?.status, err?.message);
  if (res.headersSent) return res.end();
  if (err instanceof Anthropic.RateLimitError) return sendJson(res, 429, { code: "rate_limited", error: "Terlalu banyak permintaan" });
  if (err instanceof Anthropic.AuthenticationError) return sendJson(res, 500, { code: "config", error: "API key Claude tidak valid" });
  if (err instanceof Anthropic.APIError) return sendJson(res, 502, { code: "upstream", error: "Claude API sedang bermasalah" });
  return sendJson(res, 500, { code: "error", error: "Terjadi kesalahan di server" });
}

// Chat: teks dialirkan per potongan supaya balasan lead muncul seperti sedang diketik.
async function streamChat(res, messages) {
  const stream = client.beta.messages.stream(claudeParams(messages, "low"));
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      if (!res.headersSent) res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-cache" });
      res.write(event.delta.text);
    }
  }
  const final = await stream.finalMessage();
  if (final.stop_reason === "refusal" && !res.headersSent) return sendJson(res, 502, { code: "refusal", error: "Model menolak membalas" });
  if (!res.headersSent) res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
  res.end();
}

async function complete(res, messages, effort) {
  const r = await client.beta.messages.create(claudeParams(messages, effort));
  if (r.stop_reason === "refusal") return sendJson(res, 502, { code: "refusal", error: "Model menolak membalas" });
  sendJson(res, 200, { text: r.content.filter((b) => b.type === "text").map((b) => b.text).join("") });
}

// Pengetahuan agent dari Google Sheet, disimpan 5 menit. Kalau sheet sedang tidak bisa dibaca,
// versi terakhir yang berhasil tetap dipakai supaya latihan tidak berhenti.
let knowledge = null, knowledgeAt = 0;
async function getKnowledge(force) {
  if (!KNOWLEDGE_SHEET_ID) throw Object.assign(new Error("KNOWLEDGE_SHEET_ID belum disetel"), { status: 503 });
  if (!force && knowledge && Date.now() - knowledgeAt < 5 * 60_000) return knowledge;
  try {
    knowledge = await fetchKnowledge(KNOWLEDGE_SHEET_ID);
    knowledgeAt = Date.now();
  } catch (err) {
    console.error("Gagal memuat sheet pengetahuan:", err.message);
    if (!knowledge) throw Object.assign(err, { status: 502 });
  }
  return knowledge;
}

// Data report di Sheets disimpan 60 detik; dikosongkan setiap ada sesi atau coaching baru
let reportCache = null, reportCacheAt = 0;
async function reportData() {
  if (!reportCache || Date.now() - reportCacheAt > 60_000) { reportCache = await sheets("list"); reportCacheAt = Date.now(); }
  return reportCache;
}

async function sheets(action, data) {
  if (!SHEETS_URL || !SHEETS_SECRET) throw Object.assign(new Error("Spreadsheet belum disetel"), { status: 503 });
  // Apps Script membalas 302 ke googleusercontent; fetch mengikutinya otomatis
  const r = await fetch(SHEETS_URL, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ secret: SHEETS_SECRET, action, data }) });
  const j = await r.json().catch(() => ({ ok: false, error: `Apps Script membalas ${r.status}` }));
  if (!j.ok) throw Object.assign(new Error(j.error || "Spreadsheet error"), { status: 502 });
  return j;
}

// ===== Klaim lead dan monitor live =====
// shortcut: klaim lead dan sesi live hanya di memori, jadi hilang saat server restart/deploy; pindah ke file atau Sheets kalau perlu permanen
const claims = new Map(); // personaId -> { name, key, at }
// Kalau sudah ada akun sales aktif, lead dari sheet dibagi otomatis bergiliran; tanpa akun pribadi kembali ke sistem ambil lead
async function autoAssign() {
  const names = store.rotation();
  if (!names.length) return null;
  try { return assignLeads((await getKnowledge()).personas.map((p) => p.id), names); }
  catch { return null; }
}
const live = new Map();   // id sesi -> data sesi dari browser sales
const watchers = new Set(); // koneksi SSE SPV yang sedang membuka monitor
function broadcast() {
  if (!watchers.size) return;
  const data = `data: ${JSON.stringify(liveList())}\n\n`;
  for (const r of watchers) r.write(data);
}
const salesTurns = (x) => x.transcript.filter((m) => m.role === "sales").length;

function validLive(b) {
  return b && typeof b.id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(b.id) &&
    typeof b.salesName === "string" && b.salesName.trim() && b.salesName.length <= 40 &&
    typeof b.persona === "string" && b.persona.length <= 80 &&
    Array.isArray(b.transcript) && b.transcript.length <= 200 &&
    b.transcript.every((m) => (m?.role === "sales" || m?.role === "lead") && typeof m.text === "string" && m.text.length <= 4000) &&
    (b.prompt === undefined || (typeof b.prompt === "string" && b.prompt.length <= 60_000));
}

// Skor sementara memakai prompt penilaian yang sama, versi cepat (effort low) dan ringkas.
async function scoreInterim(x) {
  x.scoring = true;
  x.lastTry = Date.now();
  const n = salesTurns(x);
  try {
    const r = await client.beta.messages.create(claudeParams([{ role: "user", content: x.prompt +
      "\n\nABAIKAN format JSON di atas. Ini PENILAIAN SEMENTARA: percakapan masih berlangsung, jadi nilai performa sales sejauh ini saja dan jangan hukum closing yang memang belum waktunya. " +
      'Balas HANYA JSON: {"dimensi":{"rapport":n,"discovery":n,"objection":n,"jebakan":n,"product":n,"closing":n,"komunikasi":n},"catatan":"satu kalimat saran paling penting untuk sales saat ini"}' }], "low"));
    const text = r.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    x.interim = { skor: totalScore(j.dimensi), dimensi: j.dimensi, catatan: String(j.catatan || ""), atSales: n, at: Date.now() };
  } catch (err) {
    console.error("Skor sementara gagal:", err.message);
  } finally {
    x.scoring = false;
    broadcast();
  }
}

function liveList() {
  const now = Date.now();
  for (const [id, x] of live) if (now - x.updatedAt > (x.evaluated ? 15 : 30) * 60_000) live.delete(id);
  return [...live.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((x) => {
    // Skor sementara hanya dihitung saat SPV sedang memantau, maksimal sekali per 20 detik per sesi (termasuk kalau percobaan sebelumnya gagal)
    const n = salesTurns(x);
    if (watchers.size && !x.evaluated && x.prompt && n > 0 && !x.scoring && (!x.interim || x.interim.atSales < n) && now - (x.lastTry || 0) > 20_000) scoreInterim(x);
    return { id: x.id, salesName: x.salesName, persona: x.persona, personaId: x.personaId, label: x.label, msgCount: x.transcript.length,
      transcript: x.transcript.slice(-60), typing: !!x.typing, updatedAt: x.updatedAt, ended: x.ended, evaluated: x.evaluated, finalScore: x.finalScore,
      interim: x.interim || null, scoring: !!x.scoring };
  });
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  const who = whoOf(req), role = who?.role;
  try {
    if (req.method === "GET" && pathname === "/healthz") return sendJson(res, 200, { ok: true });
    if (req.method === "GET" && pathname === "/login") {
      if (role) { res.writeHead(302, { location: "/" }); return res.end(); }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" }); // selalu ambil versi terbaru setelah deploy
      return res.end(LOGIN);
    }
    if (req.method === "POST" && pathname === "/api/login") {
      const ip = clientIp(req);
      if (blocked(ip)) return sendJson(res, 429, { code: "rate_limited", error: "Terlalu banyak percobaan. Coba lagi 15 menit lagi." });
      const { username, password } = await readBody(req, 10_000);
      const r = checkLogin(username, password);
      if (!r) { failedLogin(ip); return sendJson(res, 401, { code: "invalid_login", error: "Username atau password salah" }); }
      attempts.delete(ip);
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "set-cookie": sessionCookie(req, r) });
      return res.end(JSON.stringify({ role: r.role }));
    }
    if (req.method === "POST" && pathname === "/api/logout") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "set-cookie": "sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" });
      return res.end("{}");
    }
    if (!role) {
      if (pathname.startsWith("/api/")) return sendJson(res, 401, { code: "login_required", error: "Silakan login dulu" });
      res.writeHead(302, { location: "/login" });
      return res.end();
    }
    if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" }); // selalu ambil versi terbaru setelah deploy
      return res.end(INDEX);
    }
    if (req.method === "GET" && pathname === "/api/me") return sendJson(res, 200, { role, name: who.name, personal: who.personal });
    // Report tim dan ringkasan coaching hanya untuk SPV
    if ((pathname === "/api/data" || pathname === "/api/coaching" || pathname === "/api/weekly" || pathname === "/api/phone/grant" || (pathname.startsWith("/api/live") && req.method === "GET") || pathname === "/api/accounts" || pathname === "/api/corrections") && role !== "spv")
      return sendJson(res, 403, { code: "forbidden", error: "Report tim hanya untuk SPV" });

    if (req.method === "GET" && pathname === "/api/claims") {
      const auto = await autoAssign();
      if (auto) return sendJson(res, 200, Object.fromEntries(Object.entries(auto).map(([id, name]) => [id, { name, auto: true }])));
      return sendJson(res, 200, Object.fromEntries([...claims].map(([id, c]) => [id, { name: c.name }])));
    }
    if (req.method === "POST" && pathname === "/api/claims") {
      const body = await readBody(req, 10_000), { personaId, action } = body, name = nameFor(who, body.name);
      if (typeof personaId !== "string" || !/^[A-Za-z0-9-]{1,40}$/.test(personaId) || typeof name !== "string" || !name.trim() || name.length > 40)
        return sendJson(res, 400, { code: "invalid", error: "Data klaim tidak valid" });
      const cur = claims.get(personaId), key = keyOf(name), auto = await autoAssign();
      if (auto?.[personaId]) {
        if (action === "release") return sendJson(res, 400, { code: "auto", error: "Lead dibagi otomatis sesuai urutan sales" });
        if (role !== "sales" || keyOf(auto[personaId]) !== key) return sendJson(res, 409, { code: "taken", error: `Lead ini untuk ${auto[personaId]}` });
        return sendJson(res, 200, { ok: true });
      }
      if (action === "claim") {
        // Akun SPV hanya memantau, jadi tidak bisa mengambil lead (kecuali mode laptop tanpa akun)
        if (role !== "sales" && ENV_ACCOUNTS.length) return sendJson(res, 403, { code: "forbidden", error: "Akun SPV hanya untuk memantau" });
        if (cur && cur.key !== key) return sendJson(res, 409, { code: "taken", error: `Lead ini sudah dipegang ${cur.name}` });
        if (!cur) claims.set(personaId, { name: name.trim(), key, at: Date.now() });
        return sendJson(res, 200, { ok: true });
      }
      if (action === "release") {
        if (cur && cur.key !== key && role !== "spv") return sendJson(res, 403, { code: "forbidden", error: `Lead ini dipegang ${cur.name}` });
        claims.delete(personaId);
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 400, { code: "invalid", error: "Aksi tidak dikenal" });
    }
    if (req.method === "POST" && pathname === "/api/live") {
      const b = await readBody(req);
      b.salesName = nameFor(who, b.salesName);
      if (!validLive(b)) return sendJson(res, 400, { code: "invalid", error: "Data sesi live tidak valid" });
      const prev = live.get(b.id);
      live.set(b.id, { ...prev, id: b.id, salesName: b.salesName.trim(), persona: b.persona, personaId: String(b.personaId || ""), label: b.label ? String(b.label).slice(0, 30) : "",
        transcript: b.transcript, prompt: b.prompt || prev?.prompt || "", typing: !!b.typing, ended: !!b.ended, evaluated: !!b.evaluated,
        finalScore: Number.isFinite(b.finalScore) ? b.finalScore : null, updatedAt: Date.now() });
      broadcast();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "GET" && pathname === "/api/live") return sendJson(res, 200, liveList());
    if (req.method === "GET" && pathname === "/api/live/stream") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      watchers.add(res);
      res.write(`data: ${JSON.stringify(liveList())}\n\n`);
      const ping = setInterval(() => res.write(": ping\n\n"), 15_000); // jaga koneksi tetap terbuka
      req.on("close", () => { clearInterval(ping); watchers.delete(res); });
      return;
    }

    // Tes telepon mingguan: kuota per sales, suara lead dari ElevenLabs lewat server supaya API key tidak sampai ke browser
    if (req.method === "GET" && pathname === "/api/phone") {
      if (role === "spv") return sendJson(res, 200, { enabled: !!ELEVENLABS_API_KEY, usage: phone.list(Date.now()) });
      const name = nameFor(who, new URL(req.url, "http://x").searchParams.get("name") || "");
      return sendJson(res, 200, { enabled: !!ELEVENLABS_API_KEY, ...(name.trim() ? phone.status(keyOf(name), Date.now()) : { used: 0, left: 0 }) });
    }
    if (req.method === "POST" && pathname === "/api/phone/start") {
      const name = nameFor(who, (await readBody(req, 10_000)).name);
      if (!ELEVENLABS_API_KEY) return sendJson(res, 503, { code: "disabled", error: "Tes telepon belum diaktifkan admin" });
      if (role !== "sales") return sendJson(res, 403, { code: "forbidden", error: "Akun SPV hanya untuk memantau" });
      if (typeof name !== "string" || !name.trim() || name.length > 40) return sendJson(res, 400, { code: "invalid", error: "Nama tidak valid" });
      const token = phone.start(keyOf(name), name.trim(), Date.now());
      if (!token) return sendJson(res, 429, { code: "quota", error: "Tes telepon minggu ini sudah dipakai. Minta SPV memberi 1x ulang kalau perlu." });
      return sendJson(res, 200, { token });
    }
    if (req.method === "POST" && pathname === "/api/phone/grant") {
      const { salesKey } = await readBody(req, 10_000);
      if (!phone.grant(String(salesKey || ""), Date.now())) return sendJson(res, 404, { code: "not_found", error: "Sales ini belum tes telepon minggu ini" });
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && pathname === "/api/tts") {
      const { token, text, persona, name } = await readBody(req, 20_000);
      const t = typeof text === "string" ? text.trim() : "";
      if (!ELEVENLABS_API_KEY) return sendJson(res, 503, { code: "disabled", error: "Suara belum diaktifkan" });
      if (!t || t.length > 1000 || !phone.charge(String(token || ""), keyOf(nameFor(who, String(name || ""))), t.length, Date.now()))
        return sendJson(res, 403, { code: "tts_denied", error: "Batas suara panggilan ini habis" });
      const p = Object.fromEntries(["id", "panggilan", "latar", "gaya", "kelamin"].map((k) => [k, String(persona?.[k] ?? "").slice(0, 400)]));
      const prof = voiceProfile(p);
      const voiceId = pickVoice(await getVoices(), prof, p.id || p.panggilan) || (prof.gender === "m" ? ELEVENLABS_VOICE_M : ELEVENLABS_VOICE_F);
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_64`, {
        method: "POST", headers: { "xi-api-key": ELEVENLABS_API_KEY, "content-type": "application/json", accept: "audio/mpeg" },
        body: JSON.stringify({ text: t, model_id: ELEVENLABS_MODEL, language_code: "id", voice_settings: { speed: prof.speed } }),
      });
      if (!r.ok) { console.error("ElevenLabs gagal:", r.status, (await r.text()).slice(0, 300)); return sendJson(res, 502, { code: "tts_failed", error: "Suara gagal dibuat" }); }
      res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "no-store" });
      return res.end(Buffer.from(await r.arrayBuffer()));
    }

    if (req.method === "POST" && pathname === "/api/claude") {
      const { messages, mode } = await readBody(req);
      if (!validMessages(messages)) return sendJson(res, 400, { code: "invalid", error: "Pesan tidak valid" });
      try {
        if (mode === "grade") return await complete(res, messages, "high");
        if (mode === "quick") return await complete(res, messages, "low");
        return await streamChat(res, messages);
      }
      catch (err) { return claudeError(res, err); }
    }

    // Kelemahan seorang sales dari riwayatnya; kalau Sheets bermasalah, latihan tetap jalan tanpa mode adaptif
    if (req.method === "GET" && pathname === "/api/weakness") {
      const name = nameFor(who, new URL(req.url, "http://x").searchParams.get("name") || "");
      if (!name.trim() || name.length > 40) return sendJson(res, 400, { code: "invalid", error: "Nama tidak valid" });
      try { return sendJson(res, 200, { profile: weaknessProfile(withCorrections((await reportData()).sessions, corrections), keyOf(name)) }); }
      catch (err) { console.error("Profil kelemahan gagal:", err.message); return sendJson(res, 200, { profile: null }); }
    }
    if (req.method === "GET" && pathname === "/api/accounts") return sendJson(res, 200, store.list());
    if (req.method === "POST" && pathname === "/api/accounts") {
      const { action, name, username, active } = await readBody(req, 10_000);
      if (action === "create") {
        // Nama juga harus unik, karena report dikelompokkan per nama
        if (store.accounts.some((x) => keyOf(x.name) === keyOf(String(name || "")))) return sendJson(res, 409, { code: "taken", error: "Sudah ada akun dengan nama itu" });
        return sendJson(res, 200, { password: store.create(name, username) });
      }
      if (action === "reset") return sendJson(res, 200, { password: store.reset(username) });
      if (action === "toggle") { store.setActive(username, active); return sendJson(res, 200, { ok: true }); }
      if (action === "move") { store.move(username, Number(active)); return sendJson(res, 200, { ok: true }); }
      return sendJson(res, 400, { code: "invalid", error: "Aksi tidak dikenal" });
    }
    if (req.method === "GET" && pathname === "/api/knowledge") {
      const k = await getKnowledge(new URL(req.url, "http://x").searchParams.has("refresh"));
      return sendJson(res, 200, { ...k, loadedAt: knowledgeAt });
    }
    if (req.method === "GET" && pathname === "/api/data") {
      const { sessions, coaching } = await reportData();
      return sendJson(res, 200, { sessions: withCorrections(sessions, corrections), coaching });
    }
    if (req.method === "GET" && pathname === "/api/weekly") {
      const offset = Math.max(-52, Math.min(0, parseInt(new URL(req.url, "http://x").searchParams.get("offset"), 10) || 0));
      return sendJson(res, 200, weeklyReport(withCorrections((await reportData()).sessions, corrections), store.list(), Date.now(), offset));
    }
    if (req.method === "POST" && pathname === "/api/corrections") {
      const c = validCorrection(await readBody(req, 20_000));
      if (!c) return sendJson(res, 400, { code: "invalid", error: "Skor tiap aspek harus 1–5" });
      // Nilai asli AI diambil dari data di server, bukan dari browser
      const s = (await reportData()).sessions.find((x) => sessionKey(x) === c.sessionKey);
      if (!s) return sendJson(res, 404, { code: "not_found", error: "Sesi tidak ditemukan" });
      corrections[c.sessionKey] = { ...c, persona: s.persona, ai: { dimensi: s.eval?.dimensi, label: s.eval?.label }, by: who.username, at: Date.now() };
      saveCorrections();
      return sendJson(res, 200, { ok: true });
    }
    // Contoh koreksi SPV terbaru (tanpa nama sales) supaya coach menilai dengan standar yang sama
    if (req.method === "GET" && pathname === "/api/calibration") return sendJson(res, 200, calibrationList(corrections));
    if (req.method === "POST" && pathname === "/api/sessions") {
      const rec = await readBody(req);
      if (who.personal) Object.assign(rec, { salesName: who.name, salesKey: keyOf(who.name), username: who.username });
      if (typeof rec.salesName !== "string" || !rec.salesName.trim() || rec.salesName.length > 40 || typeof rec.eval !== "object" || !Number.isFinite(rec.createdAt))
        return sendJson(res, 400, { code: "invalid", error: "Data sesi tidak valid" });
      await sheets("addSession", rec);
      reportCache = null;
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && pathname === "/api/coaching") {
      const c = await readBody(req);
      if (typeof c.key !== "string" || !/^[a-z0-9-]{1,60}$/.test(c.key)) return sendJson(res, 400, { code: "invalid", error: "Key tidak valid" });
      await sheets("setCoaching", c);
      reportCache = null;
      return sendJson(res, 200, { ok: true });
    }
    sendJson(res, 404, { error: "Tidak ditemukan" });
  } catch (err) {
    console.error(pathname, err.message);
    if (!res.headersSent) sendJson(res, err.status || 500, { code: "error", error: err.message });
  }
});

// Hanya dengar di localhost; publik masuk lewat Caddy (HTTPS) di depan
server.listen(Number(PORT), "127.0.0.1", () => console.log(`Latihan sales jalan di http://127.0.0.1:${PORT}`));
