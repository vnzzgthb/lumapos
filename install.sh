#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
MODE="${1:-native}"
case "$MODE" in
  docker|native|auto) ;;
  *) echo 'Gunakan bash install.sh native atau bash install.sh docker'; exit 1 ;;
esac
if [[ -f ./lumapos.sh ]] && { command -v node >/dev/null 2>&1 || [[ "$MODE" == "docker" ]]; }; then
  exec bash ./lumapos.sh install --mode "$MODE" --non-interactive
fi
case "$MODE" in
  docker) node scripts/install.mjs docker ;;
  native|auto)
    if [[ -f .env.local ]]; then echo "Konfigurasi sudah ada. Baca docs/UPDATE.md."; exit 1; fi
    command -v psql >/dev/null
    npm ci --no-audit --no-fund --loglevel=error
    read -rsp 'Sandi postgres lokal: ' password
    echo
    LUMAPOS_SETUP_PASSWORD="$password" node scripts/install.mjs native
    unset password
    npm run build
    echo 'Jalankan npm start -- -H 127.0.0.1'
    ;;
esac
