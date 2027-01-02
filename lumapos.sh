#!/usr/bin/env bash
# LumaPOS Manajer 1-Pintu (Adaptif untuk Linux, macOS & Docker)
set -euo pipefail
umask 077

APP_DIR="$(cd "$(dirname "$(realpath "$0" 2>/dev/null || printf '%s' "$0")")" && pwd)"
cd "$APP_DIR"

CMD="${1:-}"

acquire_lock() {
  if command -v flock >/dev/null 2>&1 && [[ -d .git ]]; then
    exec 9> .git/lumapos-update.lock
    flock -n 9 || { echo '[ERROR] Backup, update atau restore lain sedang berjalan.' >&2; return 1; }
  fi
}

release_lock() {
  exec 9>&- 2>/dev/null || true
}

# Audit & operasi rilis VPS tetap diteruskan ke update.py dengan lock resmi
case "$CMD" in
  check|verify|ready|launch|rollback|cleanup)
    acquire_lock
    [[ ! -e .git/lumapos-restore.pending ]] || { echo 'Restore belum selesai. Periksa bash restore.sh rollback dahulu.' >&2; exit 1; }
    exec python3 -B update.py "$CMD"
    ;;
esac

# Jika Node.js 20+ tersedia di host, gunakan otak lintas-platform manage.mjs
# Catatan: jangan pegang flock di sini karena backup-lumapos.sh & restore.sh mengambil lock sendiri.
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
  if [[ "$NODE_MAJOR" -ge 20 ]]; then
    exec node scripts/manage.mjs "$@"
  fi
fi

# ==============================================================================
# Fallback VPS Docker Tanpa Node.js di Host (Menu Lengkap [0-12])
# ==============================================================================

dc() {
  if [[ -f .env.local ]]; then
    docker compose --env-file .env.local -f docker-compose.yml "$@"
  else
    docker compose -f docker-compose.yml "$@"
  fi
}

read_env_val() {
  local key="$1"
  [[ -f .env.local ]] || return 0
  python3 - "$key" <<'PY' 2>/dev/null || true
import re, sys
key = sys.argv[1]
for line in open('.env.local', encoding='utf-8-sig'):
    s = line.strip()
    if not s or s.startswith('#'): continue
    m = re.match(r'^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$', s)
    if m and m.group(1) == key:
        v = m.group(2).strip()
        if (v.startswith('"') and v.endswith('"')) or (v.startswith("'") and v.endswith("'")):
            v = v[1:-1]
        print(v)
        break
PY
}

wait_health() {
  local i
  for i in $(seq 1 25); do
    if curl -fsS --max-time 2 http://127.0.0.1:3200/api/health 2>/dev/null | grep -q '"connected"'; then
      return 0
    fi
    sleep 1
  done
  return 1
}

docker_install() {
  if [[ -f .env.local ]]; then
    echo "[ERROR] .env.local sudah ada. Gunakan menu [2] Update atau cek status."
    return 1
  fi
  command -v docker >/dev/null 2>&1 || { echo "[ERROR] Docker belum terpasang."; return 1; }
  docker compose version >/dev/null 2>&1 || { echo "[ERROR] Docker Compose v2 belum tersedia."; return 1; }
  docker info >/dev/null 2>&1 || { echo "[ERROR] Docker daemon belum aktif."; return 1; }

  echo "[1/4] Membuat konfigurasi .env.local dari .env.example..."
  python3 - <<'PY'
import secrets
from pathlib import Path
keys = {k: secrets.token_hex(32) for k in ('ADMIN_DB','APP','AUTH','PLATFORM','RAHASIA_SESI','ADMIN_WEB')}
tpl = Path('.env.example').read_text(encoding='utf-8')
for k, v in keys.items():
    tpl = tpl.replace('GANTI_' + k, v)
tpl = tpl.replace('# AUTH_MFA_KEY=', 'AUTH_MFA_KEY=' + secrets.token_hex(32), 1)
Path('.env.local').write_text(tpl, encoding='utf-8')
PY
  chmod 600 .env.local

  echo "[2/4] Menyalakan database PostgreSQL 16 (lumapos-db)..."
  dc up -d --wait lumapos-db

  echo "[3/4] Menyiapkan 3 akun role terbatas & skema keamanan..."
  local app_pw auth_pw plat_pw
  app_pw="$(read_env_val APP_DATABASE_URL | sed -E 's|.*://[^:]+:([^@]+)@.*|\1|')"
  auth_pw="$(read_env_val AUTH_DATABASE_URL | sed -E 's|.*://[^:]+:([^@]+)@.*|\1|')"
  plat_pw="$(read_env_val PLATFORM_DATABASE_URL | sed -E 's|.*://[^:]+:([^@]+)@.*|\1|')"
  dc exec -T lumapos-db psql -U lumapos -d lumapos_db -X -v ON_ERROR_STOP=1 <<SQL
BEGIN;
CREATE ROLE lumapos_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${app_pw}';
CREATE ROLE lumapos_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${auth_pw}';
CREATE ROLE lumapos_platform LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${plat_pw}';
COMMIT;
SQL
  dc exec -T lumapos-db psql -U lumapos -d lumapos_db -X -v ON_ERROR_STOP=1 < db/admin/auth-role.sql
  dc exec -T lumapos-db psql -U lumapos -d lumapos_db -X -v ON_ERROR_STOP=1 < db/admin/runtime-roles.sql

  local rows
  rows="$(python3 - <<'PY'
from pathlib import Path
files = sorted((Path('db/init')).glob('*.sql'), key=lambda p: int(p.name.split('-')[0]))
post14 = [f for f in files if int(f.name.split('-')[0]) >= 15]
print(', '.join(f"({int(f.name.split('-')[0])}, '{f.name}')" for f in post14))
PY
)"
  if [[ -n "$rows" ]]; then
    dc exec -T lumapos-db psql -U lumapos -d lumapos_db -X -v ON_ERROR_STOP=1 <<SQL
BEGIN;
CREATE TABLE IF NOT EXISTS public.lumapos_deployments (version integer PRIMARY KEY, filename text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON public.lumapos_deployments FROM PUBLIC;
INSERT INTO public.lumapos_deployments(version, filename) VALUES ${rows} ON CONFLICT (version) DO NOTHING;
COMMIT;
SQL
  fi

  echo "[4/4] Membangun & menyalakan lumapos-web..."
  LUMAPOS_WEB_IMAGE="lumapos-main:$(git rev-parse HEAD 2>/dev/null || echo local)" \
    dc up -d --build --wait lumapos-web
  echo "[OK] Instalasi selesai! Buka http://localhost:3200/login (kredensial Super Admin ada di .env.local)."
}

docker_update() {
  (
    set -euo pipefail
    [[ -f .env.local ]] || { echo "[ERROR] .env.local tidak ditemukan. Jalankan Install dahulu." >&2; exit 1; }
    [[ ! -e .git/lumapos-restore.pending ]] || { echo "[ERROR] Restore sebelumnya belum selesai." >&2; exit 1; }

    case "$(git remote get-url origin 2>/dev/null || true)" in
      https://github.com/vnzzgthb/lumapos|https://github.com/vnzzgthb/lumapos.git|git@github.com:vnzzgthb/lumapos.git|ssh://git@github.com/vnzzgthb/lumapos.git) ;;
      *) echo "[ERROR] Remote origin tidak sesuai repo resmi vnzzgthb/lumapos." >&2; exit 1 ;;
    esac
    [[ $(git branch --show-current) == main ]] || { echo "[ERROR] Pindah ke branch main terlebih dulu." >&2; exit 1; }
    git -c core.fileMode=false diff --quiet HEAD -- || { echo "[ERROR] Ada perubahan lokal belum di-commit." >&2; exit 1; }

    echo "[1/5] Mengambil pembaruan kode dari GitHub (main)..."
    git fetch -q --no-tags origin refs/heads/main
    git -c core.fileMode=false merge --ff-only --no-overwrite-ignore FETCH_HEAD

    echo "[2/5] Backup otomatis sebelum update..."
    release_lock
    bash scripts/backup-lumapos.sh

    local bdir snap
    bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
    mkdir -p "$bdir/env-snapshots"
    snap="$bdir/env-snapshots/env-$(date +%Y-%m-%d_%H%M).local"
    cp .env.local "$snap" && chmod 600 "$snap"

    acquire_lock
    python3 -B - <<'PY'
from pathlib import Path
from scripts import env_config
orig = Path('.env.local').read_bytes()
new_bytes, added = env_config.supplement(orig)
if added:
    Path('.env.local').write_bytes(new_bytes)
    print("      Opsi baru ditambahkan sebagai komentar di .env.local:", ", ".join(added))
PY
    chmod 600 .env.local

    echo "[3/5] Memeriksa migrasi SQL baru..."
    local db_user db_name has_dep has_marker applied pending
    db_user="$(read_env_val POSTGRES_USER)"; db_user="${db_user:-lumapos}"
    db_name="$(read_env_val POSTGRES_DB)"; db_name="${db_name:-lumapos_db}"
    has_dep="$(dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -qAt -c "SELECT to_regclass('public.lumapos_deployments') IS NOT NULL;")"
    has_marker="$(dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -qAt -c "SELECT to_regclass('public.platform_email_jobs') IS NOT NULL;")"
    applied=""
    if [[ "$has_dep" == "t" ]]; then
      applied="$(dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -qAt -c "SELECT filename FROM public.lumapos_deployments ORDER BY version;")"
    elif [[ "$has_marker" == "t" ]]; then
      local seed_rows
      seed_rows="$(python3 - <<'PY'
from pathlib import Path
files = sorted((Path('db/init')).glob('*.sql'), key=lambda p: int(p.name.split('-')[0]))
post14 = [f for f in files if int(f.name.split('-')[0]) >= 15]
print(', '.join(f"({int(f.name.split('-')[0])}, '{f.name}')" for f in post14))
PY
)"
      dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 <<SQL
BEGIN;
CREATE TABLE IF NOT EXISTS public.lumapos_deployments (version integer PRIMARY KEY, filename text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON public.lumapos_deployments FROM PUBLIC;
INSERT INTO public.lumapos_deployments(version, filename) VALUES ${seed_rows} ON CONFLICT (version) DO NOTHING;
COMMIT;
SQL
      applied="$(dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -qAt -c "SELECT filename FROM public.lumapos_deployments ORDER BY version;")"
    fi

    pending="$(APPLIED="$applied" python3 - <<'PY'
import os
from pathlib import Path
done = set(os.environ.get('APPLIED', '').splitlines())
files = sorted((Path('db/init')).glob('*.sql'), key=lambda p: int(p.name.split('-')[0]))
for f in files:
    if int(f.name.split('-')[0]) >= 15 and f.name not in done:
        print(f.name)
PY
)"
    if [[ -n "$pending" ]]; then
      while IFS= read -r mig; do
        [[ -n "$mig" ]] || continue
        local ver="${mig%%-*}"
        echo "      Menerapkan migrasi $mig..."
        {
          echo "BEGIN;"
          cat "db/init/$mig"
          echo "INSERT INTO public.lumapos_deployments(version, filename) VALUES (${ver}, '${mig}') ON CONFLICT (version) DO NOTHING;"
          echo "COMMIT;"
        } | dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1
      done <<< "$pending"
      for adm in db/admin/auth-role.sql db/admin/runtime-roles.sql db/admin/restore-access.sql; do
        [[ -f "$adm" ]] && dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 < "$adm"
      done
    else
      echo "      Skema database sudah mutakhir."
    fi

    echo "[4/5] Membangun ulang & menyalakan lumapos-web..."
    LUMAPOS_WEB_IMAGE="lumapos-main:$(git rev-parse HEAD)" \
      dc up -d --build --no-deps lumapos-web

    echo "[5/5] Memeriksa kesehatan web (/api/health)..."
    if wait_health; then
      echo "[OK] Update selesai dan web sehat!"
    else
      echo "[ERROR] Web belum merespons sehat dalam 25 detik. Periksa log via menu [9]." >&2
      exit 1
    fi
  )
}

docker_backup_interactive() {
  local remote="${RCLONE_REMOTE:-}"
  if [[ -z "$remote" ]] && command -v rclone >/dev/null 2>&1; then
    local remotes
    remotes="$(rclone listremotes 2>/dev/null | tr '\n' ' ' || true)"
    if [[ -n "${remotes// /}" ]]; then
      echo "Remote rclone terdeteksi: $remotes"
      read -r -p "Unggah ke rclone? Ketik tujuan (mis. ${remotes%% *}lumapos-backups) atau Enter untuk lokal saja: " remote
    fi
  fi
  if [[ -n "$remote" ]]; then
    RCLONE_REMOTE="$remote" bash scripts/backup-lumapos.sh
  else
    bash scripts/backup-lumapos.sh
  fi
}

docker_doctor() {
  local branch rev site_url demo bdir bcount latest remotes health_txt
  branch="$(git branch --show-current 2>/dev/null || echo '-')"
  rev="$(git rev-parse --short HEAD 2>/dev/null || echo '-')"
  site_url="$(read_env_val NEXT_PUBLIC_SITE_URL)"; site_url="${site_url:-(belum disetel)}"
  demo="$(read_env_val NEXT_PUBLIC_ENABLE_DEMO_PREVIEW)"; demo="${demo:-false}"
  bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
  bcount=0; latest=""
  if [[ -d "$bdir" ]]; then
    bcount="$(find "$bdir" -maxdepth 1 -name 'lumapos-db-*.sql.gz' 2>/dev/null | wc -l | tr -d ' ')"
    latest="$(find "$bdir" -maxdepth 1 -name 'lumapos-db-*.sql.gz' -printf '%f\n' 2>/dev/null | sort | tail -n 1 || true)"
  fi
  remotes="Tidak terpasang"
  if command -v rclone >/dev/null 2>&1; then
    remotes="$(rclone listremotes 2>/dev/null | tr '\n' ',' | sed 's/,$//' || true)"
    remotes="Siap (${remotes:-belum ada remote})"
  fi
  if curl -fsS --max-time 2 http://127.0.0.1:3200/api/health 2>/dev/null | grep -q '"connected"'; then
    health_txt="SEHAT (DB connected)"
  else
    health_txt="Mati / Belum merespons"
  fi
  echo "================================================================"
  echo "  DIAGNOSTIK & STATUS SERVER LUMAPOS"
  echo "================================================================"
  echo "  OS / Platform     : linux (mode fallback Docker tanpa Node host)"
  echo "  Folder Proyek     : $APP_DIR"
  echo "  Git Branch/Commit : $branch @ $rev"
  echo "  Konfigurasi       : $([[ -f .env.local ]] && echo '.env.local tersedia' || echo 'BELUM ADA (.env.local)')"
  echo "  Origin Situs      : $site_url (Demo mode: $demo)"
  echo "  Status Web (:3200): $health_txt"
  echo "  Backup Lokal      : $bcount set di $bdir${latest:+ (terbaru: $latest)}"
  echo "  Rclone            : $remotes"
  echo "  Cloudflared       : $(command -v cloudflared >/dev/null 2>&1 && echo 'Siap' || echo 'Tidak terpasang')"
  echo "================================================================"
  dc ps 2>/dev/null || true
}

docker_audit() {
  local sub="${1:-}"
  if [[ -z "$sub" ]]; then
    echo "Pilih jenis audit/operasi:"
    echo "  [1] ready   - Kesiapan produksi lengkap"
    echo "  [2] launch  - Audit peluncuran komersial & langganan"
    echo "  [3] verify  - Cocokkan image/volume/domain web aktif"
    echo "  [4] check   - Cek prasyarat update"
    read -r -p "Pilihan [1-4]: " c
    case "${c:-1}" in
      1) sub="ready" ;; 2) sub="launch" ;; 3) sub="verify" ;; 4) sub="check" ;; *) sub="ready" ;;
    esac
  fi
  (
    acquire_lock
    python3 -B update.py "$sub"
  )
}

docker_logs() {
  echo "--- Log terakhir lumapos-web ---"
  docker logs --tail 60 lumapos-web 2>/dev/null || true
  if [[ -f /var/log/lumapos-backup.log ]]; then
    echo ""
    echo "--- Log terakhir backup (/var/log/lumapos-backup.log) ---"
    tail -n 25 /var/log/lumapos-backup.log
  fi
}

docker_tunnel() {
  command -v cloudflared >/dev/null 2>&1 || {
    echo "[ERROR] cloudflared belum terpasang di VPS ini."
    return 1
  }
  local tok
  tok="${CLOUDFLARE_TUNNEL_TOKEN:-$(read_env_val CLOUDFLARE_TUNNEL_TOKEN)}"
  if [[ -n "$tok" ]]; then
    echo "[INFO] Menjalankan Cloudflare Tunnel permanen..."
    TUNNEL_TOKEN="$tok" cloudflared tunnel --no-autoupdate run
  else
    echo "[INFO] Menjalankan Cloudflare Quick Tunnel ke http://127.0.0.1:3200 (Ctrl+C berhenti)..."
    cloudflared tunnel --url http://127.0.0.1:3200
  fi
}

docker_schedule() {
  local current active
  current="$(crontab -l 2>/dev/null || true)"
  active="$(printf '%s\n' "$current" | grep -E 'lumapos-auto-backup|/scripts/backup-lumapos\.sh' || true)"
  echo "Jadwal backup LumaPOS di crontab saat ini:"
  [[ -n "$active" ]] && printf '  %s\n' "$active" || echo "  (Belum terpasang)"
  echo "  [1] Pasang / Ubah jadwal backup harian"
  echo "  [2] Nonaktifkan jadwal backup LumaPOS"
  echo "  [0] Kembali"
  read -r -p "Pilihan [0-2]: " ch
  case "${ch:-0}" in
    1)
      read -r -p "Jam backup (0-23, default 2 untuk 02:00): " hr; hr="${hr:-2}"
      read -r -p "Menit (0-59, default 0): " mn; mn="${mn:-0}"
      local rem="" remotes=""
      if command -v rclone >/dev/null 2>&1; then
        remotes="$(rclone listremotes 2>/dev/null | tr '\n' ' ' || true)"
        [[ -n "${remotes// /}" ]] && echo "Remote rclone terdeteksi: $remotes"
      fi
      read -r -p "Tujuan rclone (opsional, mis. ${remotes%% *}lumapos-backups, Enter untuk lokal saja): " rem
      local rpart=""
      [[ -n "$rem" ]] && rpart="RCLONE_REMOTE=\"${rem}\" "
      local newline="${mn} ${hr} * * * umask 077 && ${rpart}/bin/bash \"${APP_DIR}/scripts/backup-lumapos.sh\" >> /var/log/lumapos-backup.log 2>&1 # lumapos-auto-backup"
      {
        printf '%s\n' "$current" | grep -Ev 'lumapos-auto-backup|/scripts/backup-lumapos\.sh' || true
        printf '%s\n' "$newline"
      } | crontab -
      echo "[OK] Jadwal cron dipasang: $newline"
      ;;
    2)
      { printf '%s\n' "$current" | grep -Ev 'lumapos-auto-backup|/scripts/backup-lumapos\.sh' || true; } | crontab -
      echo "[OK] Jadwal backup LumaPOS dihapus dari crontab."
      ;;
  esac
}

docker_uninstall() {
  local bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
  echo "================================================================"
  echo "  UNINSTALL LUMAPOS (AMAN & BERTAHAP)"
  echo "  Catatan: Folder backup ($bdir) TIDAK PERNAH dihapus otomatis."
  echo "================================================================"
  read -r -p "Hentikan & hapus container Docker LumaPOS (data tetap aman)? [y/N]: " ans
  [[ "$ans" =~ ^[yY] ]] || { echo "Uninstall dibatalkan."; return 0; }
  dc down
  read -r -p "Hapus JUGA volume database, uploads, dan .env.local? [y/N]: " purge
  if [[ "$purge" =~ ^[yY] ]]; then
    read -r -p "Ketik persis 'HAPUS DATA' untuk konfirmasi: " phrase
    if [[ "$phrase" == "HAPUS DATA" ]]; then
      dc down -v --rmi local
      rm -f .env.local
      echo "[OK] Volume database, image lokal, dan .env.local dihapus."
    else
      echo "Konfirmasi tidak cocok. Data persisten tetap aman."
    fi
  else
    echo "[OK] Container dihentikan. Data database dan .env.local tetap dipertahankan."
  fi
}

case "$CMD" in
  install) docker_install ;;
  update) docker_update ;;
  start|restart) dc up -d && dc restart lumapos-web && wait_health && echo "[OK] Web aktif (:3200)." ;;
  stop) dc stop && echo "[OK] Container dihentikan." ;;
  backup) shift || true; RCLONE_REMOTE="${RCLONE_REMOTE:-}" bash scripts/backup-lumapos.sh "$@" ;;
  restore) shift || true; exec bash restore.sh "$@" ;;
  doctor|status) docker_doctor ;;
  audit) shift || true; docker_audit "${1:-}" ;;
  logs) docker_logs ;;
  tunnel) docker_tunnel ;;
  schedule) docker_schedule ;;
  uninstall) docker_uninstall ;;
  "")
    while true; do
      status_txt="Siaga"
      if curl -fsS --max-time 1 http://127.0.0.1:3200/api/health 2>/dev/null | grep -q '"connected"'; then
        status_txt="Aktif (:3200)"
      elif [[ ! -f .env.local ]]; then
        status_txt="Belum Terpasang"
      fi
      echo ""
      echo "================================================================"
      echo "  LUMAPOS - MANAJER 1-PINTU (ADAPTIF · DOCKER)"
      echo "  OS: linux | Mode: docker | Status: $status_txt"
      echo "================================================================"
      echo "  [1]  Install / Pasang Aplikasi"
      echo "  [2]  Update Aplikasi (Auto-Backup + Migrasi SQL + Cek Kesehatan)"
      echo "  [3]  Jalankan / Restart Aplikasi"
      echo "  [4]  Hentikan Aplikasi (Stop)"
      echo "  [5]  Backup Data & Database (SQL + Uploads + SHA-256)"
      echo "  [6]  Restore / Verifikasi Backup"
      echo "  [7]  Diagnostik & Status Server (doctor)"
      echo "  [8]  Audit Kesiapan Produksi & Jualan (ready / launch)"
      echo "  [9]  Lihat Log Aplikasi & Backup"
      echo "  [10] Jalankan Cloudflare Tunnel (:3200)"
      echo "  [11] Jadwal Auto-Backup Otomatis (Cron + Rclone)"
      echo "  [12] Uninstall Aplikasi"
      echo "  [0]  Keluar"
      echo "----------------------------------------------------------------"
      read -r -p "Pilih menu [0-12]: " choice || exit 0
      case "$choice" in
        1) docker_install || true ;;
        2) docker_update || true ;;
        3) (dc up -d && dc restart lumapos-web && wait_health && echo "[OK] Web aktif (:3200).") || true ;;
        4) dc stop || true ;;
        5) docker_backup_interactive || true ;;
        6) bash restore.sh || true ;;
        7) docker_doctor || true ;;
        8) docker_audit || true ;;
        9) docker_logs || true ;;
        10) docker_tunnel || true ;;
        11) docker_schedule || true ;;
        12) docker_uninstall || true ;;
        0|q|Q) exit 0 ;;
        *) echo "Pilihan tidak valid. Masukkan angka 0 sampai 12." ;;
      esac
    done
    ;;
  *)
    echo "Penggunaan: ./lumapos.sh [install|update|start|stop|backup|restore|doctor|audit|logs|tunnel|schedule|uninstall]" >&2
    exit 1
    ;;
esac
