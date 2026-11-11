#!/bin/sh
# Isi atau ganti ANTHROPIC_API_KEY di .env tanpa menampilkan key di layar, lalu restart aplikasi.
set -e
cd "$(dirname "$0")/.."
printf "Tempel Claude API key lalu tekan Enter: "
stty -echo; read -r KEY; stty echo; echo
[ -n "$KEY" ] || { echo "Key kosong, dibatalkan."; exit 1; }
grep -v '^ANTHROPIC_API_KEY=' .env > .env.tmp || true
echo "ANTHROPIC_API_KEY=$KEY" >> .env.tmp
mv .env.tmp .env && chmod 600 .env
sudo docker compose up -d --build --force-recreate
echo "Selesai. API key tersimpan dan aplikasi sudah di-restart."
