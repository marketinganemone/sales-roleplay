# Ruang Latihan Sales Mitra

Web app roleplay untuk melatih tim sales franchise Cara Baca Ajaib. Sales chat dengan calon mitra (diperankan Claude) yang punya kendala tersembunyi dan pertanyaan jebakan. Setelah selesai, sales mendapat skor dan catatan perbaikan. Semua hasil tersimpan di Google Sheets dan bisa dilihat di halaman Report Tim.

```
Browser ──HTTPS──> Caddy (VPS) ──> server.js (Node) ──> Claude API
                                          └──────────> Apps Script ──> Google Sheets
```

- `public/index.html`: tampilan (daftar lead, room chat, profil lead, report)
- `server.js`: server Node tanpa framework. Berisi login tim, proxy ke Claude API (balasan chat di-stream), dan proxy ke Sheets. API key tidak pernah sampai ke browser.
- `apps-script/Code.gs`: script penyimpan data di Google Sheet
- `deploy/`: konfigurasi Caddy (HTTPS) dan systemd

Model: `claude-opus-5-5`. Chat roleplay memakai effort `low` supaya cepat, penilaian memakai `high`. Kalau model menolak membalas, API otomatis mencoba model cadangan (`fallbacks: "default"`).

## 1. Google Sheets

1. Buat Google Sheet baru, misalnya "Report Latihan Sales".
2. Buka **Extensions → Apps Script**, hapus isi `Code.gs`, lalu tempel isi `apps-script/Code.gs`.
3. Buka **Project Settings → Script Properties → Add property**, isi `SECRET` dengan string acak yang panjang. Simpan nilainya untuk `.env`.
4. Klik **Deploy → New deployment → Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone** (data tetap aman karena tiap request wajib membawa `SECRET`)
5. Izinkan akses, lalu salin URL yang berakhiran `/exec`. URL ini jadi nilai `SHEETS_URL`.

Sheet `Sesi` dan `Coaching` dibuat otomatis saat data pertama masuk. Kolom terakhir (`Data (JSON)`) dipakai aplikasi, jadi jangan diedit. Kolom lainnya bebas dipakai untuk filter atau pivot.

Kalau `Code.gs` diubah nanti, buat versi baru lewat **Deploy → Manage deployments → Edit → New version** supaya URL-nya tetap sama.

## 2. DNS

Untuk VPS yang punya alamat IP, pakai **A record**, bukan CNAME:

| Type | Name | Value |
|---|---|---|
| A | `roleplay` | IP publik VPS |

CNAME hanya bisa menunjuk ke nama domain lain, bukan ke IP. CNAME baru dipakai kalau VPS punya hostname sendiri (misalnya `vps123.provider.com`), dengan record `CNAME roleplay → vps123.provider.com`. Kalau domain dikelola lewat Cloudflare, set proxy ke **DNS only** (awan abu-abu) dulu sampai HTTPS jalan.

## 3. VPS (Ubuntu/Debian)

```bash
# Node.js 22 LTS dan Caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs caddy git

# User khusus aplikasi dan kode
sudo useradd --system --home /opt/sales-roleplay roleplay
sudo git clone https://github.com/<akun>/sales-roleplay.git /opt/sales-roleplay
cd /opt/sales-roleplay
sudo npm ci --omit=dev
sudo cp .env.example .env
sudo nano .env            # isi API key, login tim, SHEETS_URL, SHEETS_SECRET
sudo chown -R roleplay:roleplay /opt/sales-roleplay
sudo chmod 600 .env

# Jalankan sebagai service
sudo cp deploy/sales-roleplay.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sales-roleplay

# HTTPS lewat Caddy
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Repo ini private, jadi `git clone` di VPS butuh akses. Cara paling gampang: tambahkan **deploy key** (read-only) di GitHub → repo → Settings → Deploy keys, lalu clone pakai alamat SSH (`git@github.com:<akun>/sales-roleplay.git`).

Pastikan port 80 dan 443 terbuka (`sudo ufw allow 80,443/tcp` kalau pakai ufw). Setelah DNS aktif, buka `https://roleplay.anemoneindonesia.com` dan login dengan `TEAM_USER` / `TEAM_PASS`.

### Update setelah ada perubahan

```bash
cd /opt/sales-roleplay && sudo -u roleplay git pull && sudo -u roleplay npm ci --omit=dev && sudo systemctl restart sales-roleplay
```

### Cek kalau ada masalah

```bash
sudo journalctl -u sales-roleplay -f     # log aplikasi
curl -u sales:PASSWORD http://127.0.0.1:3000/healthz
```

## Jalankan di laptop

```bash
npm install
cp .env.example .env      # isi minimal ANTHROPIC_API_KEY
npm start                 # http://127.0.0.1:3000
```

Tanpa `TEAM_USER`, halaman terbuka tanpa login. Tanpa `SHEETS_URL`, latihan tetap jalan, tapi hasilnya tidak tersimpan.

## Mengganti skenario

Persona, kendala, pertanyaan jebakan, dan fakta produk ada di bagian atas `<script>` di `public/index.html` (`PERSONAS`, `KENDALA`, `JEBAKAN`, `PRODUK`). Isi fakta franchise yang resmi di `PRODUK` supaya penilaian product knowledge akurat.

## Catatan keamanan

- Satu login dipakai bersama seluruh tim. Ganti `TEAM_PASS` kalau ada anggota tim yang keluar.
- Prompt disusun di browser, jadi siapa pun yang punya login tim bisa memakai endpoint `/api/claude` untuk hal lain. Pantau pemakaian di Anthropic Console dan pasang spend limit di sana.
