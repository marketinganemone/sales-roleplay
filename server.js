// Server latihan roleplay sales: menyajikan halaman, meneruskan chat ke Claude API,
// dan menyimpan/membaca report di Google Sheets (lewat Apps Script web app).
import http from "node:http";
import { readFile } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { fetchKnowledge } from "./knowledge.js";

const { PORT = "3000", TEAM_USER, TEAM_PASS, SPV_USER, SPV_PASS, SHEETS_URL, SHEETS_SECRET, KNOWLEDGE_SHEET_ID } = process.env;
const MODEL = "claude-opus-5-5";
const client = new Anthropic(); // membaca ANTHROPIC_API_KEY dari environment
const INDEX = await readFile(new URL("./public/index.html", import.meta.url));

// Dua akun basic auth: tim sales (latihan saja) dan SPV (latihan + report tim).
// Tanpa akun sama sekali (mis. saat coba di laptop) halaman terbuka dengan akses SPV.
const ACCOUNTS = [[TEAM_USER, TEAM_PASS, "sales"], [SPV_USER, SPV_PASS, "spv"]].filter(([u, p]) => u && p);
function roleOf(req) {
  if (!ACCOUNTS.length) return "spv";
  const [scheme, b64] = (req.headers.authorization || "").split(" ");
  if (scheme !== "Basic" || !b64) return null;
  const got = Buffer.from(Buffer.from(b64, "base64").toString());
  for (const [u, p, role] of ACCOUNTS) {
    const want = Buffer.from(`${u}:${p}`);
    if (got.length === want.length && timingSafeEqual(got, want)) return role;
  }
  return null;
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

function claudeParams(messages, grade) {
  return {
    model: MODEL,
    max_tokens: grade ? 16000 : 4000,
    output_config: { effort: grade ? "high" : "low" }, // chat roleplay cepat, penilaian lebih teliti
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
  const stream = client.beta.messages.stream(claudeParams(messages, false));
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

async function complete(res, messages) {
  const r = await client.beta.messages.create(claudeParams(messages, true));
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

async function sheets(action, data) {
  if (!SHEETS_URL || !SHEETS_SECRET) throw Object.assign(new Error("Spreadsheet belum disetel"), { status: 503 });
  // Apps Script membalas 302 ke googleusercontent; fetch mengikutinya otomatis
  const r = await fetch(SHEETS_URL, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ secret: SHEETS_SECRET, action, data }) });
  const j = await r.json().catch(() => ({ ok: false, error: `Apps Script membalas ${r.status}` }));
  if (!j.ok) throw Object.assign(new Error(j.error || "Spreadsheet error"), { status: 502 });
  return j;
}

const server = http.createServer(async (req, res) => {
  const role = roleOf(req);
  if (!role) {
    res.writeHead(401, { "www-authenticate": 'Basic realm="Latihan Sales", charset="UTF-8"' });
    return res.end("Login diperlukan");
  }
  const { pathname } = new URL(req.url, "http://x");
  try {
    if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(INDEX);
    }
    if (req.method === "GET" && pathname === "/healthz") return sendJson(res, 200, { ok: true });
    if (req.method === "GET" && pathname === "/api/me") return sendJson(res, 200, { role });
    // Report tim dan ringkasan coaching hanya untuk SPV
    if ((pathname === "/api/data" || pathname === "/api/coaching") && role !== "spv")
      return sendJson(res, 403, { code: "forbidden", error: "Report tim hanya untuk SPV" });

    if (req.method === "POST" && pathname === "/api/claude") {
      const { messages, mode } = await readBody(req);
      if (!validMessages(messages)) return sendJson(res, 400, { code: "invalid", error: "Pesan tidak valid" });
      try { return mode === "grade" ? await complete(res, messages) : await streamChat(res, messages); }
      catch (err) { return claudeError(res, err); }
    }

    if (req.method === "GET" && pathname === "/api/knowledge") {
      const k = await getKnowledge(new URL(req.url, "http://x").searchParams.has("refresh"));
      return sendJson(res, 200, { ...k, loadedAt: knowledgeAt });
    }
    if (req.method === "GET" && pathname === "/api/data") {
      const { sessions, coaching } = await sheets("list");
      return sendJson(res, 200, { sessions, coaching });
    }
    if (req.method === "POST" && pathname === "/api/sessions") {
      const rec = await readBody(req);
      if (typeof rec.salesName !== "string" || !rec.salesName.trim() || rec.salesName.length > 40 || typeof rec.eval !== "object" || !Number.isFinite(rec.createdAt))
        return sendJson(res, 400, { code: "invalid", error: "Data sesi tidak valid" });
      await sheets("addSession", rec);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && pathname === "/api/coaching") {
      const c = await readBody(req);
      if (typeof c.key !== "string" || !/^[a-z0-9-]{1,60}$/.test(c.key)) return sendJson(res, 400, { code: "invalid", error: "Key tidak valid" });
      await sheets("setCoaching", c);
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
