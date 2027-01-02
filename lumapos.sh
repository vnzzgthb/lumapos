#!/usr/bin/env bash
# LumaPOS Manajer 1-Pintu (Adaptif untuk Linux, macOS & Docker)
set -euo pipefail
umask 077

cd "$(dirname "$(realpath "$0" 2>/dev/null || printf '%s' "$0")")"

CMD="${1:-}"

# Audit & operasi rilis VPS tetap diteruskan ke update.py dengan lock resmi
case "$CMD" in
  check|verify|ready|launch|rollback|cleanup)
    if command -v flock >/dev/null 2>&1 && [[ -d .git ]]; then
      exec 9> .git/lumapos-update.lock
      flock -n 9 || { echo 'Backup, update atau restore lain sedang berjalan.' >&2; exit 1; }
    fi
    [[ ! -e .git/lumapos-restore.pending ]] || { echo 'Restore belum selesai. Periksa bash restore.sh rollback dahulu.' >&2; exit 1; }
    exec python3 -B update.py "$CMD"
    ;;
esac

# Jika Node.js 20+ tersedia di host, gunakan otak lintas-platform manage.mjs
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
  if [[ "$NODE_MAJOR" -ge 20 ]]; then
    # Jangan pegang flock untuk backup/restore karena backup-lumapos.sh & restore.sh mengambil lock sendiri
    if [[ "$CMD" == "update" || "$CMD" == "uninstall" ]] && command -v flock >/dev/null 2>&1 && [[ -d .git ]]; then
      exec 9> .git/lumapos-update.lock
      flock -n 9 || { echo 'Backup, update atau restore lain sedang berjalan.' >&2; exit 1; }
    fi
    exec node scripts/manage.mjs "$@"
  fi
fi

# Fallback Bash murni untuk VPS Docker-only tanpa Node.js di host
docker_status() {
  echo "================================================================"
  echo "  LUMAPOS - MANAJER 1-PINTU (MODE FALLBACK DOCKER)"
  echo "================================================================"
  docker compose --env-file .env.local -f docker-compose.yml ps 2>/dev/null || true
  curl -fsS --max-time 3 http://127.0.0.1:3200/api/health 2>/dev/null && echo "" || echo "Web (:3200) belum merespons."
}

docker_update() {
  if command -v flock >/dev/null 2>&1 && [[ -d .git ]]; then
    exec 9> .git/lumapos-update.lock
    flock -n 9 || { echo 'Backup, update atau restore lain sedang berjalan.' >&2; exit 1; }
  fi
  [[ $(git branch --show-current) == main ]] || { echo 'Pindah ke main terlebih dulu.' >&2; exit 1; }
  git -c core.fileMode=false diff --quiet HEAD -- || { echo 'Ada perubahan lokal. Update dibatalkan.' >&2; exit 1; }
  git fetch -q --no-tags origin refs/heads/main
  git merge-base --is-ancestor HEAD FETCH_HEAD || { echo 'Riwayat main berbeda.' >&2; exit 1; }
  git -c core.fileMode=false merge --ff-only --no-overwrite-ignore FETCH_HEAD
  bash scripts/backup-lumapos.sh
  LUMAPOS_WEB_IMAGE="lumapos-main:$(git rev-parse HEAD)" \
    docker compose --env-file .env.local -f docker-compose.yml up -d --build --no-deps lumapos-web
}

case "$CMD" in
  doctor|status) docker_status ;;
  start|restart) docker compose --env-file .env.local -f docker-compose.yml up -d && docker compose --env-file .env.local -f docker-compose.yml restart lumapos-web ;;
  stop) docker compose --env-file .env.local -f docker-compose.yml stop ;;
  backup) shift || true; exec bash scripts/backup-lumapos.sh "$@" ;;
  restore) shift || true; exec bash restore.sh "$@" ;;
  update) docker_update ;;
  logs) docker logs --tail 60 lumapos-web ;;
  uninstall)
    read -r -p "Hentikan container Docker LumaPOS (data volume tetap aman)? [y/N]: " ans
    [[ "$ans" =~ ^[yY] ]] && docker compose --env-file .env.local -f docker-compose.yml down
    ;;
  "")
    while true; do
      echo ""
      echo "LUMAPOS - MANAJER 1-PINTU (VPS DOCKER TANPA NODE HOST)"
      echo "  [1] Status & Cek Kesehatan"
      echo "  [2] Update Aplikasi (Auto-Backup + Rebuild)"
      echo "  [3] Start / Restart Web"
      echo "  [4] Stop Container"
      echo "  [5] Backup Data & Database"
      echo "  [6] Restore Backup"
      echo "  [7] Lihat Log Web"
      echo "  [8] Audit Kesiapan Produksi (ready)"
      echo "  [9] Uninstall Container"
      echo "  [0] Keluar"
      read -r -p "Pilih menu [0-9]: " choice
      case "$choice" in
        1) docker_status ;;
        2) docker_update ;;
        3) docker compose --env-file .env.local -f docker-compose.yml up -d && docker compose --env-file .env.local -f docker-compose.yml restart lumapos-web ;;
        4) docker compose --env-file .env.local -f docker-compose.yml stop ;;
        5) bash scripts/backup-lumapos.sh ;;
        6) bash restore.sh ;;
        7) docker logs --tail 60 lumapos-web ;;
        8) python3 -B update.py ready ;;
        9) docker compose --env-file .env.local -f docker-compose.yml down ;;
        0) exit 0 ;;
        *) echo "Pilihan tidak valid." ;;
      esac
    done
    ;;
  *)
    echo "[ERROR] Node.js 20+ dibutuhkan di host untuk perintah '$CMD'. Pasang Node.js atau jalankan menu fallback." >&2
    exit 1
    ;;
esac
