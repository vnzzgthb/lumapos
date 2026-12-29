#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
case "${1:-native}" in
  docker) node scripts/install.mjs docker ;;
  native)
    if [[ -f .env.local ]]; then echo "Konfigurasi sudah ada. Baca docs/UPDATE.md."; exit 1; fi
    command -v psql >/dev/null
    npm ci
    read -rsp 'Sandi postgres lokal: ' password
    echo
    LUMAPOS_SETUP_PASSWORD="$password" node scripts/install.mjs native
    unset password
    npm run build
    echo 'Jalankan npm start -- -H 127.0.0.1'
    ;;
  *) echo 'Gunakan bash install.sh native atau bash install.sh docker'; exit 1 ;;
esac
