# Ruang Latihan Sales Mitra

Web app roleplay untuk melatih tim sales franchise Cara Baca Ajaib. Sales chat dengan calon mitra (diperankan Claude) yang punya kendala tersembunyi dan pertanyaan jebakan. Setelah selesai, sales mendapat skor dan catatan perbaikan. Semua hasil tersimpan di Google Sheets dan bisa dilihat di halaman Report Tim.

```
Browser ──HTTPS──> Caddy (VPS) ──> server.js (Node, Docker) ──> Claude API
                                          └──────────────────> Apps Script ──> Google Sheets
```

- `public/index.html`: tampilan (daftar lead, room chat, profil lead, report)
- `server.js`: server Node tanpa framework. Berisi login tim, proxy ke Claude API (balasan chat di-stream), dan proxy ke Sheets. API key tidak pernah sampai ke browser.
- `apps-script/Code.gs`: script penyimpan data di Google Sheet
- `Dockerfile`, `compose.yml`: menjalankan aplikasi sebagai container
- `deploy/Caddyfile`: blok yang ditambahkan ke Caddy di server
- `deploy/set-api-key.sh`: mengisi Claude API key di server tanpa menampilkannya di layar

Model: `claude-opus-5-5`. Chat roleplay memakai effort `low` supaya cepat, penilaian memakai `high`. Kalau model menolak membalas, API otomatis mencoba model cadangan (`fallbacks: "default"`).

## 1. Google Sheets

1. Buka Google Sheet "Report Latihan Sales" (atau buat baru).
2. Buka **Extensions → Apps Script**, hapus isi `Code.gs`, lalu tempel isi `apps-script/Code.gs`.
3. Klik **Deploy → New deployment → Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone** (data tetap aman karena tiap request wajib membawa secret)
4. Izinkan akses, lalu salin URL yang berakhiran `/exec`. URL ini jadi nilai `SHEETS_URL` di `.env`.
5. Buat secret sekali saja dari server (secret langsung masuk ke `.env` tanpa tampil di layar):

```bash
cd /opt/sales-roleplay
S=$(curl -sL -d '{"action":"init"}' "$(grep ^SHEETS_URL= .env | cut -d= -f2-)" | python3 -c 'import sys,json; print(json.load(sys.stdin)["secret"])') \
  && grep -v '^SHEETS_SECRET=' .env > .env.tmp && echo "SHEETS_SECRET=$S" >> .env.tmp && mv .env.tmp .env && chmod 600 .env \
  && sudo docker compose up -d --force-recreate
```

Kalau secret perlu diganti, hapus property `SECRET` di **Project Settings → Script Properties**, lalu jalankan perintah di atas lagi.

Sheet `Sesi` dan `Coaching` dibuat otomatis saat data pertama masuk. Kolom terakhir (`Data (JSON)`) dipakai aplikasi, jadi jangan diedit. Kolom lainnya bebas dipakai untuk filter atau pivot.

Kalau `Code.gs` diubah nanti, buat versi baru lewat **Deploy → Manage deployments → Edit → New version** supaya URL-nya tetap sama.

## 2. DNS

Untuk VPS yang punya alamat IP, pakai **A record**, bukan CNAME:

| Type | Name | Value |
|---|---|---|
| A | `roleplay` | IP publik VPS |

CNAME hanya bisa menunjuk ke nama domain lain, bukan ke IP. Kalau domain dikelola lewat Cloudflare, set proxy ke **DNS only** (awan abu-abu) supaya Caddy bisa membuat sertifikat HTTPS.

## 3. VPS

Server memakai Caddy yang sudah ada (stack Anemone Meet di `/opt/anemone-meet`, Docker, network host). Aplikasi ini berjalan sebagai container terpisah di port 3100.

```bash
# Kode (repo private, clone pakai deploy key read-only)
git clone git@github.com:<akun>/sales-roleplay.git /opt/sales-roleplay
cd /opt/sales-roleplay
cp .env.example .env && chmod 600 .env    # isi TEAM_PASS, SHEETS_URL, SHEETS_SECRET
./deploy/set-api-key.sh                   # isi Claude API key, lalu build dan jalankan container

# HTTPS: tambahkan blok roleplay ke Caddyfile yang sudah ada, lalu muat lewat admin API Caddy (tanpa downtime)
cat deploy/Caddyfile | sudo tee -a /opt/anemone-meet/Caddyfile
curl -X POST localhost:2019/load -H "Content-Type: text/caddyfile" --data-binary @/opt/anemone-meet/Caddyfile
```

Caddyfile di-mount sebagai satu file ke container. Kalau file di host pernah diganti (bukan diedit di tempat), container masih melihat versi lama, sehingga `caddy reload` di dalam container tidak membaca perubahan. Admin API (`localhost:2019/load`) membaca file langsung dari host, jadi selalu memakai isi terbaru. Kalau isinya salah, Caddy menolak dan tetap memakai konfigurasi lama. Saat container Caddy di-restart, Docker memasang ulang file terbaru dari host.

### Update setelah ada perubahan

```bash
cd /opt/sales-roleplay && git pull && sudo docker compose up -d --build
```

### Cek kalau ada masalah

```bash
sudo docker compose -f /opt/sales-roleplay/compose.yml logs -f --tail 50
curl -s http://127.0.0.1:3100/healthz -u sales:PASSWORD
```

## Jalankan di laptop

```bash
npm install
cp .env.example .env      # isi minimal ANTHROPIC_API_KEY
npm start                 # http://127.0.0.1:3100
```

Tanpa `TEAM_USER`, halaman terbuka tanpa login. Tanpa `SHEETS_URL`, latihan tetap jalan, tapi hasilnya tidak tersimpan.

## Tes telepon mingguan

Aktif kalau `ELEVENLABS_API_KEY` ada di `.env` (tanpa key, tombolnya tidak muncul). Sales menekan **Tes telepon mingguan** di layar lead, lalu bicara lewat tombol mikrofon: suara diubah jadi teks oleh pengenal suara browser (Chrome, bahasa Indonesia, gratis), lead menjawab dengan teks yang dibacakan ElevenLabs lewat server (`POST /api/tts`, key tidak pernah sampai ke browser). Penilaian memakai rubrik biasa ditambah aspek telepon (pembukaan, ringkas, porsi bicara, next step), dan skornya masuk kolom **Tes telepon** di Laporan mingguan.

- Jatah 1x per sales per minggu (Senin–Minggu WIB), dipotong saat panggilan dimulai, tersimpan di `data/phone.json`. SPV bisa **Beri 1x ulang** dari Laporan mingguan.
- Satu panggilan maksimal 6.000 karakter suara (sekitar 2x sesi normal), jadi kredit ElevenLabs tidak bisa kebobolan.
- Suara lead dipilih otomatis dari suara di akun ElevenLabs sesuai karakternya (`voiceProfile` di `phone.js`): jenis kelamin dari panggilan, latar, atau daftar nama umum; usia dari umur atau kata seperti "baru lulus" dan "pensiun"; tempo dari gaya komunikasi (sibuk lebih cepat, ragu lebih pelan). Lead yang sama selalu dapat suara yang sama. Suara berbahasa Indonesia yang ditambahkan ke My Voices dari Voice Library otomatis diutamakan.
- Opsional di `.env`: `ELEVENLABS_MODEL` (default `eleven_flash_v2_5`), `ELEVENLABS_VOICE_F` dan `ELEVENLABS_VOICE_M` (cadangan kalau daftar suara gagal dibaca).

## Laporan mingguan

Tombol **Laporan mingguan** (khusus SPV) merangkum latihan Senin–Minggu (WIB) dibanding minggu sebelumnya: jumlah sesi, sales aktif, rata-rata tim, sales paling progres, yang perlu perhatian, yang belum latihan (akun aktif atau yang latihan minggu lalu), aspek terlemah tim, jebakan dan kendala yang paling sering gagal, dan tabel per sales. Angka dihitung langsung dari sesi (koreksi SPV ikut terhitung) lewat `GET /api/weekly?offset=-N`; tombol **Salin ringkasan untuk WhatsApp** menyalin versi teks untuk grup tim.

## Laporan PDF per sales

Di **Report tim** (SPV), tiap kartu sales punya tombol **Download PDF**. Tombol membuka dialog print browser dengan tata letak A4; pilih **Simpan sebagai PDF**. Isinya rekap semua sesi sales itu: rata-rata skor, tren, persentase lolos jebakan dan kategori lead tepat, rata-rata dan arti tiap aspek, aspek yang paling perlu dilatih, ringkasan coaching (kalau sudah dibuat), masalah, kendala, dan jebakan yang paling sering gagal, riwayat sesi, serta **Penjelasan data** (cara tiap angka dihitung, sumber penilaian, definisi kategori lead). Nama file otomatis memakai nama sales dan tanggal.

## Kategori lead

Sales memilih kategori setelah chat, lalu coach menilai ketepatannya:

- **Hot**: modal minimal 180 juta. Idealnya juga punya kemampuan mengelola dan lokasi, tapi modal di atas 180 juta saja sudah Hot. Hot hanya dinilai tepat kalau angka modal terungkap di percakapan.
- **Warm**: sudah dijelaskan tentang Anemone dan berminat, tapi modal 180 juta belum terpenuhi atau belum diketahui.
- **Cold**: sudah membalas, tapi tidak berminat atau menolak.
- **No response**: tidak membalas sama sekali sejak awal masuk.
- **Non-franchise** dan **Pencari kerja**: bukan calon mitra, dialihkan.

Definisinya ada di `LABELS` dan prompt penilaian di `public/index.html`. Lead roleplay menyebut kisaran modal kalau ditanya, supaya kategori bisa ditentukan.

## Pembagian lead otomatis

Begitu ada akun sales aktif, lead dari sheet Persona dibagi bergiliran sesuai urutan akun di **Kelola akun** (lead ke-1 ke sales pertama, ke-2 ke sales kedua, dst.; akun nonaktif dilewati). Tiap sales hanya melihat lead miliknya ditambah lead acak (AI) buatannya sendiri, SPV melihat semua lead beserta pemegangnya. Urutan diubah dengan tombol ↑ ↓ dan langsung berlaku. Pembagian dihitung dari urutan akun (bukan disimpan di memori), jadi tidak hilang saat deploy. Tanpa akun pribadi, aplikasi kembali ke sistem "Ambil lead".

## Koreksi penilaian oleh SPV

Di Report Tim, buka detail sesi lalu pakai form **Koreksi penilaian**: skor 7 aspek (1–5), label yang benar, dan catatan. Koreksi disimpan di `data/corrections.json` (Sheets tidak diubah) dan langsung dipakai di report, rata-rata per sales, dan profil latihan adaptif; skor awal AI tetap ditampilkan. Lima koreksi terbaru (tanpa nama sales) masuk ke prompt penilaian sebagai standar kalibrasi coach.

## Latihan follow-up

Setiap lead punya tombol **Latihan follow-up**: lead sudah dikirimi penjelasan dan proposal lalu menghilang. Lead menjawab `[DIAM]` (ditampilkan "Dibaca, tidak dibalas") untuk follow-up yang generik, templat, panjang, atau mendesak, dan baru membalas kalau pesannya personal, membawa angle baru, atau berisi pertanyaan yang mudah dijawab. Setelah 4 follow-up berturut-turut tidak dibalas, sesi selesai dengan saran pindah ke telepon atau tandai No response. Coach menilai variasi angle, personalisasi, panjang pesan, dan kapan sales menyarankan telepon, memakai panduan K11 dan kasus KL-19, KL-31 s.d. KL-35.

## Latihan adaptif

Saat sales mulai chat, server membaca 10 sesi terakhir sales itu dari sheet Report (`weakness.js`): dua aspek dengan skor terendah (ditambah aspek ketiga kalau rata-ratanya di bawah 3), pertanyaan jebakan yang membuatnya terjebak, kendala yang tidak tergali atau tertangani buruk, dan masalah yang sering muncul. Lead roleplay mendapat target rahasia untuk menguji kelemahan itu, jebakan dan kendala yang dulu gagal diprioritaskan muncul lagi, dan coach menilai progresnya (membaik, sama, atau memburuk). Profil diperbarui otomatis setiap ada sesi baru. Sales tanpa riwayat berlatih seperti biasa.

## Database pengetahuan agent

Persona lead, kategori kendala (strategi handling, contoh respons, probing, next step), library kasus, dan rubrik penilaian dibaca langsung dari Google Sheet `KNOWLEDGE_SHEET_ID` (tab Taksonomi Kendala, Library Kasus, Persona & Skenario). Server memuat ulang isinya tiap 5 menit, jadi perubahan di sheet langsung dipakai tanpa deploy. Buka `/api/knowledge?refresh=1` untuk memaksa muat ulang saat itu juga.

- Sheet harus dibagikan **siapa saja yang punya link bisa melihat**.
- Judul kolom header dipakai untuk mencocokkan data, jadi kolom boleh ditambah atau digeser, asal judul kolom yang sudah ada tidak diganti.
- Tab dicari lewat gid di `knowledge.js`. Kalau tab dihapus lalu dibuat ulang, perbarui gid-nya.
- Pesan pembuka lead diambil apa adanya dari kolom "Kalimat pembuka lead".
- Tab **5. Pertanyaan Jebakan** (pertanyaan, yang diuji, arah jawaban benar, jangan dilakukan) dipakai lead dan coach. Tab **6. Fakta Produk** dipakai coach; hanya fakta berstatus **Terverifikasi** yang boleh dipakai untuk menyalahkan angka sales. Dua tab ini opsional: kalau dihapus, aplikasi memakai bank jebakan bawaan di `public/index.html`.

```bash
npm test   # tes parser CSV dan pembacaan sheet
```

## Catatan keamanan

- Sales mengambil lead dengan tombol "Ambil lead & mulai chat". Lead yang sudah diambil terkunci untuk sales lain sampai dilepas (oleh pemegangnya atau SPV). Data klaim disimpan di memori server, jadi ikut terhapus saat server restart.
- Akun SPV hanya untuk memantau (tanpa kolom nama dan latihan). Setelah login, SPV masuk ke **Monitor live**: siapa sedang latihan dengan lead mana dan skor sementaranya. Tombol **Buka di room chat** menampilkan percakapan secara realtime (server-sent events di `/api/live/stream`), lengkap dengan tanda lead sedang mengetik dan panel skor. Skor sementara dihitung Claude (effort low) hanya saat ada SPV yang tersambung, paling sering sekali per 20 detik per sesi.
- **Akun per sales:** SPV membuat akun tiap sales dari menu **Kelola akun** (nama + username, password awal dibuat otomatis dan ditampilkan sekali), bisa reset password dan menonaktifkan akun. Password disimpan sebagai hash scrypt di `data/accounts.json` (volume Docker, tidak masuk git). Sales yang login dengan akun pribadi tidak bisa mengganti nama; server memakai nama akun untuk report, klaim lead, monitor, dan profil kelemahan. Reset password atau menonaktifkan akun langsung mengeluarkan sesi yang sedang berjalan. Akun bersama `TEAM_USER` tetap bisa dipakai selama transisi; hapus dari `.env` kalau semua sales sudah punya akun.
- Login lewat halaman `/login` (username + password). Ada dua akun: `TEAM_USER`/`TEAM_PASS` untuk tim sales (hanya latihan chat) dan `SPV_USER`/`SPV_PASS` untuk SPV (latihan, Report Tim, ringkasan coaching). Server menolak akun sales yang membuka report (403), dan tombol report disembunyikan untuk mereka.
- Sesi disimpan di cookie HttpOnly bertanda tangan, berlaku 7 hari. Mengganti password mana pun otomatis mengeluarkan semua sesi lama. Login gagal dibatasi 10 kali per IP per 15 menit.
- Ganti password kalau ada anggota tim yang keluar, lalu jalankan `sudo docker compose up -d --force-recreate`.
- Prompt disusun di browser, jadi siapa pun yang punya login tim bisa memakai endpoint `/api/claude` untuk hal lain. Pantau pemakaian di Anthropic Console dan pasang spend limit di sana.
