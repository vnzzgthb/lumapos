#!/usr/bin/env bash
# Run against a clean standalone build on the local test machine only.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# != 0 || $EUID == 0 || ! -f .next/standalone/server.js || ! -x ${LUMAPOS_CHROMIUM:-} ]]; then
  echo "Gunakan pengguna biasa, build standalone bersih dan path LUMAPOS_CHROMIUM." >&2
  exit 1
fi
for item in .env .env.* .next/standalone/.env .next/standalone/.env.*; do
  if [[ -e $item && ${item##*/} != .env.example ]]; then
    echo "Gunakan salinan terpisah tanpa konfigurasi lokal." >&2
    exit 1
  fi
done
python3 -c 'import playwright.sync_api, qrcode, zxingcpp, PIL'
cp -R .next/static .next/standalone/.next/
cp -R public .next/standalone/
npm test
for suite in install update backup restore readiness; do
  python3 "scripts/test-$suite.py"
done
for suite in integration security checkout stress register qris commerce billing renewal load; do
  npm run "test:$suite"
done
echo "Seluruh pemeriksaan lokal lulus. Verifikasi lingkungan produksi tetap diperlukan."
