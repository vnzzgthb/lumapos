#!/usr/bin/env bash
# LumaPOS Manajer 1-Pintu (Adaptif untuk Linux, macOS & Docker)
set -euo pipefail
umask 077

APP_DIR="$(cd "$(dirname "$(realpath "$0" 2>/dev/null || printf '%s' "$0")")" && pwd)"
cd "$APP_DIR"

LUMAPOS_VERBOSE="${LUMAPOS_VERBOSE:-0}"
LUMAPOS_DRY_RUN=0
LUMAPOS_NON_INTERACTIVE=0
LUMAPOS_SKIP_BACKUP=0
LUMAPOS_REBUILD=0
OPT_DAYS=""
OPT_KEEP_MIN=""
OPT_INCLUDE_SNAPS=""
POS_ARGS=()

_i=1
_argc=$#
while [[ $_i -le $_argc ]]; do
  _arg="${!_i}"
  case "$_arg" in
    --verbose|-v) LUMAPOS_VERBOSE=1 ;;
    --dry-run) LUMAPOS_DRY_RUN=1 ;;
    --non-interactive|-y|--yes) LUMAPOS_NON_INTERACTIVE=1 ;;
    --skip-backup) LUMAPOS_SKIP_BACKUP=1 ;;
    --rebuild) LUMAPOS_REBUILD=1 ;;
    --include-snapshots) OPT_INCLUDE_SNAPS="true" ;;
    --no-snapshots) OPT_INCLUDE_SNAPS="false" ;;
    --mode=*) ;;
    --mode) _i=$((_i + 1)) ;;
    --days=*) OPT_DAYS="${_arg#--days=}" ;;
    --days) _i=$((_i + 1)); OPT_DAYS="${!_i:-}" ;;
    --keep-min=*) OPT_KEEP_MIN="${_arg#--keep-min=}" ;;
    --keep-min) _i=$((_i + 1)); OPT_KEEP_MIN="${!_i:-}" ;;
    *) POS_ARGS+=("$_arg") ;;
  esac
  _i=$((_i + 1))
done

CMD="${POS_ARGS[0]:-}"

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
# Fallback VPS Docker Tanpa Node.js di Host (Menu Lengkap [0-14])
# ==============================================================================

IS_TTY=0
[[ -t 1 ]] && IS_TTY=1
if [[ $IS_TTY -eq 1 && -z "${NO_COLOR:-}" ]]; then
  C_ACCENT=$'\033[38;5;141m'
  C_INFO=$'\033[38;5;111m'
  C_OK=$'\033[38;5;78m'
  C_WARN=$'\033[38;5;215m'
  C_ERR=$'\033[38;5;203m'
  C_DIM=$'\033[38;5;245m'
  C_BOLD=$'\033[1m'
  C_RESET=$'\033[0m'
else
  C_ACCENT=""; C_INFO=""; C_OK=""; C_WARN=""; C_ERR=""; C_DIM=""; C_BOLD=""; C_RESET=""
fi

clear_screen() {
  [[ $IS_TTY -eq 1 ]] && printf '\033[2J\033[H' || true
}

pause_menu() {
  if [[ $IS_TTY -eq 1 ]]; then
    echo ""
    read -r -p "${C_DIM}Tekan Enter untuk kembali ke menu...${C_RESET}" _ || true
  fi
}

draw_box() {
  local title="$1"
  local color="${2:-$C_ACCENT}"
  shift 2
  python3 - "$title" "$color" "$C_BOLD" "$C_RESET" "$@" <<'PY'
import re, sys
title, color, bold, reset, *lines = sys.argv[1:]
ansi = re.compile(r'\x1b\[[0-9;]*m')
def pad(s, w):
    vis = len(ansi.sub('', s))
    return s + (' ' * max(0, w - vis))
w = 64
print(f"{color}╭{'─' * w}╮{reset}")
if title:
    print(f"{color}│{reset} {pad(bold + title + reset, w - 2)} {color}│{reset}")
    print(f"{color}├{'─' * w}┤{reset}")
for line in lines:
    print(f"{color}│{reset} {pad(line, w - 2)} {color}│{reset}")
print(f"{color}╰{'─' * w}╯{reset}")
PY
}

run_step() {
  local label="$1"
  shift
  if [[ "$LUMAPOS_VERBOSE" == "1" ]]; then
    echo "${C_ACCENT}-->${C_RESET} ${label}"
    "$@"
    return $?
  fi

  local tmp_log rc start_ts elapsed spin_idx frames ch
  tmp_log="$(mktemp /tmp/lumapos-step-XXXXXX.log)"
  chmod 600 "$tmp_log"
  start_ts="$(date +%s)"
  "$@" >"$tmp_log" 2>&1 &
  local pid=$!
  frames='|/-\\'
  spin_idx=0

  if [[ $IS_TTY -eq 1 ]]; then
    while kill -0 "$pid" 2>/dev/null; do
      elapsed=$(( $(date +%s) - start_ts ))
      ch="${frames:spin_idx%4:1}"
      printf '\r  %s[%s]%s %s %s(%ds)%s\033[K' "$C_ACCENT" "$ch" "$C_RESET" "$label" "$C_DIM" "$elapsed" "$C_RESET"
      spin_idx=$((spin_idx + 1))
      sleep 0.25
    done
  else
    printf '  [..] %s...\n' "$label"
  fi

  set +e
  wait "$pid"
  rc=$?
  set -e
  elapsed=$(( $(date +%s) - start_ts ))

  if [[ $rc -eq 0 ]]; then
    if [[ $IS_TTY -eq 1 ]]; then
      printf '\r  %s[✓]%s %s %s(%ds)%s\033[K\n' "$C_OK" "$C_RESET" "$label" "$C_DIM" "$elapsed" "$C_RESET"
    else
      printf '  [OK] %s (%ds)\n' "$label" "$elapsed"
    fi
    rm -f "$tmp_log"
    return 0
  fi

  if [[ $IS_TTY -eq 1 ]]; then
    printf '\r  %s[✗]%s %s %s(%ds)%s\033[K\n' "$C_ERR" "$C_RESET" "$label" "$C_DIM" "$elapsed" "$C_RESET"
  else
    printf '  [GAGAL] %s (%ds)\n' "$label" "$elapsed"
  fi
  cp "$tmp_log" /tmp/lumapos-last-error.log && chmod 600 /tmp/lumapos-last-error.log
  rm -f "$tmp_log"
  echo "${C_ERR}  25 baris terakhir log error (/tmp/lumapos-last-error.log):${C_RESET}" >&2
  tail -n 25 /tmp/lumapos-last-error.log | sed 's/^/    /' >&2
  return "$rc"
}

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
    echo "${C_ERR}[ERROR] .env.local sudah ada. Gunakan menu [2] Update atau [13] Reset Data.${C_RESET}"
    return 1
  fi
  command -v docker >/dev/null 2>&1 || { echo "${C_ERR}[ERROR] Docker belum terpasang.${C_RESET}"; return 1; }
  docker compose version >/dev/null 2>&1 || { echo "${C_ERR}[ERROR] Docker Compose v2 belum tersedia.${C_RESET}"; return 1; }
  docker info >/dev/null 2>&1 || { echo "${C_ERR}[ERROR] Docker daemon belum aktif.${C_RESET}"; return 1; }

  draw_box "LUMAPOS · INSTALASI BARU (DOCKER)" "$C_ACCENT" \
    "Mode      : Docker Compose (PostgreSQL 16 + Web)" \
    "Direktori : $APP_DIR"

  echo "${C_ACCENT}[1/5]${C_RESET} Memeriksa prasyarat Docker & volume..."
  if docker volume ls --format '{{.Name}}' | grep -Eq 'lumapos_(pgdata|uploads)'; then
    echo "${C_ERR}[ERROR] Volume lumapos_pgdata / lumapos_uploads sudah ada.${C_RESET}"
    return 1
  fi
  echo "  ${C_OK}[✓]${C_RESET} Prasyarat Docker terpenuhi"

  echo "${C_ACCENT}[2/5]${C_RESET} Membuat konfigurasi privat (.env.local)..."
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
  echo "  ${C_OK}[✓]${C_RESET} Konfigurasi .env.local dibuat (izin 600)"

  echo "${C_ACCENT}[3/5]${C_RESET} Menyalakan database PostgreSQL 16..."
  run_step "Menyalakan container database (lumapos-db)" dc up -d --wait lumapos-db

  echo "${C_ACCENT}[4/5]${C_RESET} Menyiapkan 3 role isolasi RLS & riwayat skema..."
  local app_pw auth_pw plat_pw
  app_pw="$(read_env_val APP_DATABASE_URL | sed -E 's|.*://[^:]+:([^@]+)@.*|\1|')"
  auth_pw="$(read_env_val AUTH_DATABASE_URL | sed -E 's|.*://[^:]+:([^@]+)@.*|\1|')"
  plat_pw="$(read_env_val PLATFORM_DATABASE_URL | sed -E 's|.*://[^:]+:([^@]+)@.*|\1|')"
  dc exec -T lumapos-db psql -U lumapos -d lumapos_db -X -v ON_ERROR_STOP=1 >/dev/null <<SQL
ALTER DATABASE lumapos_db SET timezone TO 'Asia/Jakarta';
BEGIN;
CREATE ROLE lumapos_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${app_pw}';
CREATE ROLE lumapos_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${auth_pw}';
CREATE ROLE lumapos_platform LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${plat_pw}';
COMMIT;
SQL
  dc exec -T lumapos-db psql -U lumapos -d lumapos_db -X -v ON_ERROR_STOP=1 < db/admin/auth-role.sql >/dev/null
  dc exec -T lumapos-db psql -U lumapos -d lumapos_db -X -v ON_ERROR_STOP=1 < db/admin/runtime-roles.sql >/dev/null
  local isolated
  isolated="$(dc exec -T lumapos-db psql -U lumapos -d lumapos_db -X -qAt -v ON_ERROR_STOP=1 < db/admin/readiness.sql)"
  [[ "$isolated" == "t" ]] || { echo "${C_ERR}[ERROR] Isolasi 3 role database belum valid.${C_RESET}"; return 1; }

  local rows
  rows="$(python3 - <<'PY'
from pathlib import Path
files = sorted((Path('db/init')).glob('*.sql'), key=lambda p: int(p.name.split('-')[0]))
post14 = [f for f in files if int(f.name.split('-')[0]) >= 15]
print(', '.join(f"({int(f.name.split('-')[0])}, '{f.name}')" for f in post14))
PY
)"
  if [[ -n "$rows" ]]; then
    dc exec -T lumapos-db psql -U lumapos -d lumapos_db -X -v ON_ERROR_STOP=1 >/dev/null <<SQL
BEGIN;
CREATE TABLE IF NOT EXISTS public.lumapos_deployments (version integer PRIMARY KEY, filename text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON public.lumapos_deployments FROM PUBLIC;
INSERT INTO public.lumapos_deployments(version, filename) VALUES ${rows} ON CONFLICT (version) DO NOTHING;
COMMIT;
SQL
  fi
  echo "  ${C_OK}[✓]${C_RESET} Tiga akun role DB & riwayat skema siap"

  echo "${C_ACCENT}[5/5]${C_RESET} Membangun & menyalakan web LumaPOS..."
  LUMAPOS_WEB_IMAGE="lumapos-main:$(git rev-parse HEAD 2>/dev/null || echo local)" \
    run_step "Build & start container lumapos-web" dc up -d --build --wait lumapos-web

  if wait_health; then
    draw_box "INSTALASI LUMAPOS BERHASIL" "$C_OK" \
      "Alamat Web  : ${C_INFO}http://localhost:3200/login${C_RESET}" \
      "Super Admin : superadmin" \
      "Sandi Admin : Baca PLATFORM_ADMIN_PASSWORD di .env.local" \
      "Kelola App  : ${C_DIM}bash lumapos.sh${C_RESET}"
  else
    echo "${C_WARN}[PERINGATAN] Container berjalan tetapi /api/health belum merespons. Cek menu [11] Log.${C_RESET}"
  fi
}

docker_update() {
  (
    set -euo pipefail
    [[ -f .env.local ]] || { echo "${C_ERR}[ERROR] .env.local tidak ditemukan. Jalankan Install dahulu.${C_RESET}" >&2; exit 1; }
    [[ ! -e .git/lumapos-restore.pending ]] || { echo "${C_ERR}[ERROR] Restore sebelumnya belum selesai.${C_RESET}" >&2; exit 1; }

    case "$(git remote get-url origin 2>/dev/null || true)" in
      https://github.com/vnzzgthb/lumapos|https://github.com/vnzzgthb/lumapos.git|git@github.com:vnzzgthb/lumapos.git|ssh://git@github.com/vnzzgthb/lumapos.git) ;;
      *) echo "${C_ERR}[ERROR] Remote origin tidak sesuai repo resmi vnzzgthb/lumapos.${C_RESET}" >&2; exit 1 ;;
    esac
    [[ $(git branch --show-current) == main ]] || { echo "${C_ERR}[ERROR] Pindah ke branch main terlebih dulu.${C_RESET}" >&2; exit 1; }
    git -c core.fileMode=false diff --quiet HEAD -- || { echo "${C_ERR}[ERROR] Ada perubahan lokal belum di-commit.${C_RESET}" >&2; exit 1; }

    echo "${C_BOLD}Update LumaPOS (Docker)${C_RESET}"
    run_step "Mengambil pembaruan kode dari GitHub (main)" git fetch -q --no-tags origin refs/heads/main
    run_step "Menerapkan perubahan kode (fast-forward)" git -c core.fileMode=false merge --ff-only --no-overwrite-ignore FETCH_HEAD

    release_lock
    run_step "Backup otomatis (DB + uploads + SHA-256)" bash scripts/backup-lumapos.sh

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
    print("  [✓] Opsi baru ditambahkan sebagai komentar di .env.local:", ", ".join(added))
PY
    chmod 600 .env.local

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
      dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 >/dev/null <<SQL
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
        {
          echo "BEGIN;"
          cat "db/init/$mig"
          echo "INSERT INTO public.lumapos_deployments(version, filename) VALUES (${ver}, '${mig}') ON CONFLICT (version) DO NOTHING;"
          echo "COMMIT;"
        } | dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 >/dev/null
        echo "  ${C_OK}[✓]${C_RESET} Migrasi diterapkan: $mig"
      done <<< "$pending"
      for adm in db/admin/auth-role.sql db/admin/runtime-roles.sql db/admin/restore-access.sql; do
        [[ -f "$adm" ]] && dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 < "$adm" >/dev/null
      done
    else
      echo "  ${C_OK}[✓]${C_RESET} Skema database sudah mutakhir"
    fi

    LUMAPOS_WEB_IMAGE="lumapos-main:$(git rev-parse HEAD)" \
      run_step "Membangun ulang & menyalakan lumapos-web" dc up -d --build --no-deps lumapos-web

    if wait_health; then
      echo "  ${C_OK}[✓]${C_RESET} Pemeriksaan kesehatan (/api/health) lulus"
      echo "${C_OK}Update LumaPOS selesai!${C_RESET}"
    else
      echo "  ${C_ERR}[✗]${C_RESET} Web belum merespons sehat dalam 25 detik. Cek menu [11] Log." >&2
      exit 1
    fi
  )
}

docker_apply_env() {
  local mode="${1:-fast}"
  [[ -f .env.local ]] || { echo "${C_ERR}[ERROR] .env.local tidak ditemukan. Jalankan Install dahulu.${C_RESET}" >&2; return 1; }

  local validation_out
  validation_out="$(python3 - <<'PY'
import re, sys
from pathlib import Path
env = {}
for raw in Path('.env.local').read_text(encoding='utf-8-sig').splitlines():
    s = raw.strip()
    if not s or s.startswith('#'): continue
    m = re.match(r'^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$', s)
    if not m: continue
    k, v = m.group(1), m.group(2).strip()
    if (v.startswith('"') and v.endswith('"') and len(v) >= 2) or (v.startswith("'") and v.endswith("'") and len(v) >= 2):
        v = v[1:-1]
    elif ' #' in v:
        v = v.split(' #', 1)[0].rstrip()
    env[k] = v

errors, warnings = [], []
for k, v in env.items():
    if 'GANTI_' in v:
        errors.append(f'Variabel {k} masih berisi placeholder (GANTI_*).')
if not env.get('DATABASE_URL') and not env.get('APP_DATABASE_URL'):
    errors.append('DATABASE_URL atau APP_DATABASE_URL wajib diisi.')
if len(env.get('AUTH_SECRET', '')) < 32:
    errors.append('AUTH_SECRET wajib minimal 32 karakter.')
if env.get('LUMAPOS_REQUIRE_RLS') != 'true':
    warnings.append("LUMAPOS_REQUIRE_RLS disarankan 'true' untuk isolasi data produksi.")
if env.get('NEXT_PUBLIC_ENABLE_DEMO_PREVIEW') == 'true':
    warnings.append("NEXT_PUBLIC_ENABLE_DEMO_PREVIEW masih 'true' (mode demo aktif).")

for w in warnings:
    print(f'WARN:{w}')
for e in errors:
    print(f'ERR:{e}')
sys.exit(1 if errors else 0)
PY
)" || {
    printf '%s\n' "$validation_out" | sed -n 's/^WARN:/  [!] /p'
    printf '%s\n' "$validation_out" | sed -n 's/^ERR:/  [✗] /p' >&2
    return 1
  }
  printf '%s\n' "$validation_out" | sed -n 's/^WARN:/  [!] /p'

  local live_env changed_public=""
  live_env="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' lumapos-web 2>/dev/null || true)"
  if [[ -n "$live_env" ]]; then
    changed_public="$(LIVE_ENV="$live_env" python3 - <<'PY'
import os, re
from pathlib import Path
def parse(txt):
    out = {}
    for raw in txt.splitlines():
        s = raw.strip()
        if not s or s.startswith('#'): continue
        m = re.match(r'^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$', s)
        if not m: continue
        k, v = m.group(1), m.group(2).strip()
        if (v.startswith('"') and v.endswith('"') and len(v) >= 2) or (v.startswith("'") and v.endswith("'") and len(v) >= 2):
            v = v[1:-1]
        out[k] = v
    return out
live = parse(os.environ.get('LIVE_ENV', ''))
file_env = parse(Path('.env.local').read_text(encoding='utf-8-sig'))
changed = [k for k in ('NEXT_PUBLIC_SITE_URL','NEXT_PUBLIC_ENABLE_DEMO_PREVIEW','NEXT_PUBLIC_SUPPORT_EMAIL') if live.get(k, '') != file_env.get(k, '')]
print(', '.join(changed))
PY
)"
    if [[ "$mode" != "rebuild" && -n "$changed_public" ]]; then
      echo "${C_WARN}[PERINGATAN]${C_RESET} Variabel ${changed_public} berubah dan butuh build ulang web agar tampil di browser."
      if [[ "$LUMAPOS_NON_INTERACTIVE" != "1" ]]; then
        read -r -p "Lanjut dengan Build Ulang Web agar perubahan NEXT_PUBLIC_* aktif? [Y/n]: " ans
        [[ "${ans:-y}" =~ ^[yY] ]] && mode="rebuild"
      fi
    fi
  fi

  if [[ "$LUMAPOS_DRY_RUN" == "1" ]]; then
    echo "${C_INFO}[DRY-RUN] Simulasi Terapkan .env.local (tanpa pull GitHub):${C_RESET}"
    echo "  Mode       : docker"
    echo "  Aksi       : $([[ "$mode" == "rebuild" ]] && echo 'Build ulang & recreate lumapos-web' || echo 'Terapkan cepat (recreate lumapos-web tanpa build)')"
    echo "  Validasi   : Lulus"
    [[ -n "$changed_public" ]] && echo "  NEXT_PUBLIC: $changed_public"
    return 0
  fi

  local bdir snap
  bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
  mkdir -p "$bdir/env-snapshots"
  snap="$bdir/env-snapshots/env-$(date +%Y-%m-%d_%H%M).local"
  cp .env.local "$snap" && chmod 600 "$snap"
  chmod 600 .env.local

  local cur_img
  cur_img="$(docker inspect -f '{{.Config.Image}}' lumapos-web 2>/dev/null || echo "lumapos-main:$(git rev-parse HEAD 2>/dev/null || echo local)")"
  if [[ "$mode" == "rebuild" ]]; then
    LUMAPOS_WEB_IMAGE="$cur_img" \
      run_step "Membangun ulang & menerapkan .env.local pada lumapos-web" dc up -d --build --no-deps --force-recreate lumapos-web
  else
    LUMAPOS_WEB_IMAGE="$cur_img" \
      run_step "Menerapkan .env.local baru (recreate lumapos-web)" dc up -d --no-deps --no-build --force-recreate lumapos-web
  fi

  if wait_health; then
    draw_box "PERUBAHAN .ENV.LOCAL DITERAPKAN" "$C_OK" \
      "Mode : Docker ($([[ "$mode" == "rebuild" ]] && echo 'Build ulang + Recreate' || echo 'Cepat tanpa build'))" \
      "Web  : Aktif & lulus /api/health (:3200)" \
      "Git  : Tidak diubah (tanpa pull GitHub)"
  else
    echo "${C_ERR}[✗]${C_RESET} Web belum merespons sehat dalam 25 detik. Cek menu [11] Log." >&2
    return 1
  fi
}

docker_edit_and_apply_env() {
  [[ -f .env.local ]] || { echo "${C_ERR}[ERROR] .env.local tidak ditemukan. Jalankan Install dahulu.${C_RESET}" >&2; return 1; }
  local bdir snap before_hash after_hash changed_public
  bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
  mkdir -p "$bdir/env-snapshots"
  snap="$bdir/env-snapshots/env-$(date +%Y-%m-%d_%H%M).local"
  cp .env.local "$snap" && chmod 600 "$snap"

  before_hash="$(sha256sum .env.local | awk '{print $1}')"
  local before_txt
  before_txt="$(cat .env.local)"

  local ed="${VISUAL:-${EDITOR:-}}"
  if [[ -z "$ed" ]]; then
    if command -v nano >/dev/null 2>&1; then ed="nano"; else ed="vi"; fi
  fi
  "$ed" .env.local
  chmod 600 .env.local

  after_hash="$(sha256sum .env.local | awk '{print $1}')"
  if [[ "$before_hash" == "$after_hash" ]]; then
    echo "${C_INFO}[INFO]${C_RESET} Tidak ada perubahan pada .env.local."
    return 0
  fi

  changed_public="$(BEFORE_TXT="$before_txt" python3 - <<'PY'
import os, re
from pathlib import Path
def parse(txt):
    out = {}
    for raw in txt.splitlines():
        s = raw.strip()
        if not s or s.startswith('#'): continue
        m = re.match(r'^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$', s)
        if not m: continue
        k, v = m.group(1), m.group(2).strip()
        if (v.startswith('"') and v.endswith('"') and len(v) >= 2) or (v.startswith("'") and v.endswith("'") and len(v) >= 2):
            v = v[1:-1]
        out[k] = v
    return out
a = parse(os.environ.get('BEFORE_TXT', ''))
b = parse(Path('.env.local').read_text(encoding='utf-8-sig'))
print(', '.join(k for k in ('NEXT_PUBLIC_SITE_URL','NEXT_PUBLIC_ENABLE_DEMO_PREVIEW','NEXT_PUBLIC_SUPPORT_EMAIL') if a.get(k, '') != b.get(k, '')))
PY
)"
  local target_mode="fast"
  if [[ -n "$changed_public" ]]; then
    target_mode="rebuild"
    echo "${C_WARN}[INFO]${C_RESET} Terdeteksi perubahan ${changed_public} -> disarankan Build Ulang Web."
  else
    echo "${C_OK}[✓]${C_RESET} Perubahan .env.local terdeteksi (cukup terapkan cepat tanpa build)."
  fi
  read -r -p "Terapkan perubahan .env.local sekarang? [Y/n]: " ans
  if [[ "${ans:-y}" =~ ^[yY] ]]; then
    docker_apply_env "$target_mode"
  else
    echo "Perubahan disimpan di .env.local tanpa restart web."
  fi
}

docker_update_menu() {
  draw_box "LUMAPOS · MENU UPDATE APLIKASI & ENV" "$C_ACCENT" \
    "Mode : docker  |  Konfigurasi : $([[ -f .env.local ]] && echo '.env.local siap' || echo 'Belum ada')"
  echo ""
  echo "  [1] Update Lengkap dari GitHub (Pull + Auto-Backup + Migrasi SQL + Build)"
  echo "  [2] Terapkan Perubahan .env.local Saja — Cepat (Tanpa Pull GitHub)"
  echo "  [3] Terapkan Perubahan .env.local + Build Ulang Web (Untuk NEXT_PUBLIC_*)"
  echo "  [4] Edit .env.local lalu Terapkan Perubahan (Tanpa Pull GitHub)"
  echo "  [0] Kembali ke Menu Utama"
  read -r -p $'\nPilihan [0-4]: ' sub || return 0
  echo ""
  case "${sub:-0}" in
    0|q|Q) return 0 ;;
    1) docker_update ;;
    2) docker_apply_env fast ;;
    3) docker_apply_env rebuild ;;
    4) docker_edit_and_apply_env ;;
    *) echo "${C_WARN}Pilihan tidak dikenal. Masukkan angka 0 sampai 4.${C_RESET}" ;;
  esac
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
    RCLONE_REMOTE="$remote" run_step "Backup data + unggah ke $remote" bash scripts/backup-lumapos.sh
  else
    run_step "Backup data lokal (DB + uploads + SHA-256)" bash scripts/backup-lumapos.sh
  fi
}

docker_configure_retention() {
  local bdir="$1"
  local cur_days cur_keep cur_snap
  read -r cur_days cur_keep cur_snap <<<"$(python3 -B -m scripts.daily_backup config "$bdir" get | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['retention_days'], d['keep_min'], 'y' if d['prune_snapshots'] else 'n')")"
  echo "${C_BOLD}Pengaturan Hapus Backup Otomatis:${C_RESET}"
  read -r -p "  Hapus backup lebih lama dari berapa hari? (1-3650, default ${cur_days}): " in_days
  in_days="${in_days:-$cur_days}"
  read -r -p "  Minimal berapa backup terbaru selalu disimpan? (1-100, default ${cur_keep}): " in_keep
  in_keep="${in_keep:-$cur_keep}"
  read -r -p "  Ikut bersihkan snapshot pra-update (main-*) & env lama? [y/N] (saat ini: ${cur_snap}): " in_snap
  in_snap="${in_snap:-$cur_snap}"
  local snap_bool="false"
  [[ "$in_snap" =~ ^[yY] ]] && snap_bool="true"
  python3 -B -m scripts.daily_backup config "$bdir" set "$in_days" "$in_keep" "$snap_bool" >/dev/null
  echo "${C_OK}[✓]${C_RESET} Kebijakan retensi disimpan: hapus > ${in_days} hari, simpan min ${in_keep} set (snapshot: ${snap_bool})."
}

docker_prune_manual() {
  local bdir="$1"
  local days="$OPT_DAYS" keep="$OPT_KEEP_MIN" snap="$OPT_INCLUDE_SNAPS"
  if [[ -z "$days" || -z "$keep" || -z "$snap" ]]; then
    read -r cur_days cur_keep cur_snap <<<"$(python3 -B -m scripts.daily_backup config "$bdir" get | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['retention_days'], d['keep_min'], 'true' if d['prune_snapshots'] else 'false')")"
    days="${days:-$cur_days}"
    keep="${keep:-$cur_keep}"
    snap="${snap:-$cur_snap}"
  fi
  local preview
  preview="$(python3 -B -m scripts.daily_backup prune-manual "$bdir" "$days" "$keep" "$snap" dry-run)"
  local count
  count="$(printf '%s' "$preview" | python3 -c "import json,sys; d=json.load(sys.stdin); print(len(d['deleted_sets'])+len(d['deleted_snapshots'])+len(d['deleted_env_snaps']))")"
  if [[ "$count" == "0" ]]; then
    echo "${C_INFO}[INFO]${C_RESET} Tidak ada backup lama yang memenuhi syarat hapus (> ${days} hari, menjaga min ${keep} set terbaru)."
    return 0
  fi
  printf '%s' "$preview" | python3 - "$days" "$keep" <<'PY'
import json, sys
from scripts import daily_backup
d = json.load(sys.stdin)
print(f"Kandidat hapus (> {sys.argv[1]} hari, jaga min {sys.argv[2]} set):")
for s in d['deleted_sets']: print("  - [daily]", s)
for s in d['deleted_snapshots']: print("  - [snapshot]", s)
for s in d['deleted_env_snaps']: print("  - [env]", s)
print("Total ruang akan dibebaskan:", daily_backup.format_bytes(d['freed_bytes']))
PY
  if [[ "$LUMAPOS_DRY_RUN" == "1" ]]; then
    echo "${C_INFO}[DRY-RUN]${C_RESET} Simulasi saja — tidak ada berkas yang dihapus."
    return 0
  fi
  if [[ "$LUMAPOS_NON_INTERACTIVE" != "1" ]]; then
    read -r -p "Lanjutkan hapus permanen kandidat di atas? [y/N]: " ans
    [[ "$ans" =~ ^[yY] ]] || { echo "Pembersihan dibatalkan."; return 0; }
  fi
  python3 -B -m scripts.daily_backup prune-manual "$bdir" "$days" "$keep" "$snap" | python3 -c "import json,sys; from scripts import daily_backup; d=json.load(sys.stdin); print(f'[✓] Dihapus {len(d[\"deleted_sets\"])} set, {len(d[\"deleted_snapshots\"])} snapshot, {len(d[\"deleted_env_snaps\"])} salinan env (bebas {daily_backup.format_bytes(d[\"freed_bytes\"])}).')"
}

docker_backups() {
  local bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
  local action="${POS_ARGS[1]:-}"

  if [[ "$action" == "list" || ( -z "$action" && "$LUMAPOS_NON_INTERACTIVE" == "1" ) ]]; then
    python3 -B -m scripts.daily_backup list "$bdir"
    return 0
  fi
  if [[ "$action" == "delete" ]]; then
    python3 -B -m scripts.daily_backup delete "$bdir" "${POS_ARGS[@]:2}"
    return 0
  fi
  if [[ "$action" == "prune" ]]; then
    docker_prune_manual "$bdir"
    return 0
  fi
  if [[ "$action" == "verify" ]]; then
    python3 -B -m scripts.daily_backup verify "$bdir" "${POS_ARGS[2]:-}"
    return 0
  fi
  if [[ "$action" == "retention" ]]; then
    docker_configure_retention "$bdir"
    return 0
  fi

  while true; do
    clear_screen
    draw_box "LUMAPOS · KELOLA DATA BACKUP" "$C_ACCENT" "Folder Backup : $bdir"
    echo ""
    python3 -B -m scripts.daily_backup list "$bdir" || true
    echo ""
    echo "  [1] Verifikasi Integritas (SHA-256)    [4] Atur Hapus Backup Otomatis"
    echo "  [2] Hapus Backup Tertentu              [5] Buat Backup Baru Sekarang"
    echo "  [3] Bersihkan Backup Lama Sekarang     [0] Kembali ke Menu Utama"
    read -r -p $'\nPilihan [0-5]: ' sub || return 0
    echo ""
    case "${sub:-0}" in
      0|q|Q) return 0 ;;
      1)
        read -r -p "Waktu backup (mis. 2027-01-02_0200, Enter untuk semua): " st
        python3 -B -m scripts.daily_backup verify "$bdir" ${st:+"$st"} || true
        ;;
      2)
        read -r -p "Masukkan nomor backup yang ingin dihapus (mis. 3 atau 2,4 atau 5-8, Enter batal): " sel
        if [[ -n "$sel" ]]; then
          local stamps
          stamps="$(python3 - "$bdir" "$sel" <<'PY'
import sys
from pathlib import Path
from scripts import daily_backup
info = daily_backup.scan_backups(Path(sys.argv[1]))
daily = info['daily']
if not daily: sys.exit(1)
chosen = set()
for tok in sys.argv[2].split(','):
    p = tok.strip()
    if '-' in p:
        a, b = map(int, p.split('-', 1))
        assert 1 <= a <= b <= len(daily)
        chosen.update(range(a, b + 1))
    else:
        n = int(p)
        assert 1 <= n <= len(daily)
        chosen.add(n)
for i in sorted(chosen):
    d = daily[i - 1]
    print(d['stamp'], daily_backup.format_bytes(d['total_size']))
PY
)" || { echo "${C_ERR}[ERROR] Pilihan nomor tidak valid.${C_RESET}"; pause_menu; continue; }
          echo "${C_WARN}Backup yang akan dihapus permanen:${C_RESET}"
          printf '%s\n' "$stamps" | sed 's/^/  - /'
          read -r -p "Yakin hapus permanen? [y/N]: " cf
          if [[ "$cf" =~ ^[yY] ]]; then
            local only_stamps=()
            while IFS=' ' read -r st _; do only_stamps+=("$st"); done <<< "$stamps"
            python3 -B -m scripts.daily_backup delete "$bdir" "${only_stamps[@]}" || true
          else
            echo "Penghapusan dibatalkan."
          fi
        fi
        ;;
      3) docker_prune_manual "$bdir" || true ;;
      4) docker_configure_retention "$bdir" || true ;;
      5) docker_backup_interactive || true ;;
      *) echo "${C_WARN}Pilihan tidak dikenal.${C_RESET}" ;;
    esac
    pause_menu
  done
}

docker_doctor() {
  local branch rev site_url demo bdir bcount latest remotes health_txt ret_days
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
  ret_days="$(python3 -B -m scripts.daily_backup config "$bdir" get 2>/dev/null | python3 -c "import json,sys; print(json.load(sys.stdin)['retention_days'])" 2>/dev/null || echo 14)"
  remotes="Tidak terpasang"
  if command -v rclone >/dev/null 2>&1; then
    remotes="$(rclone listremotes 2>/dev/null | tr '\n' ',' | sed 's/,$//' || true)"
    remotes="Siap (${remotes:-belum ada remote})"
  fi
  if curl -fsS --max-time 2 http://127.0.0.1:3200/api/health 2>/dev/null | grep -q '"connected"'; then
    health_txt="${C_OK}SEHAT (DB connected)${C_RESET}"
  else
    health_txt="${C_WARN}Mati / Belum merespons${C_RESET}"
  fi
  draw_box "DIAGNOSTIK & STATUS SERVER LUMAPOS" "$C_ACCENT" \
    "OS / Platform     : linux (Docker tanpa Node host)" \
    "Folder Proyek     : $APP_DIR" \
    "Git Branch/Commit : $branch @ $rev" \
    "Konfigurasi       : $([[ -f .env.local ]] && echo "${C_OK}.env.local tersedia${C_RESET}" || echo "${C_ERR}BELUM ADA (.env.local)${C_RESET}")" \
    "Origin Situs      : $site_url (Demo mode: $demo)" \
    "Status Web (:3200): $health_txt" \
    "Backup Lokal      : $bcount set di $bdir${latest:+ (terbaru: $latest)}" \
    "Retensi Otomatis  : Hapus > ${ret_days} hari" \
    "Rclone            : $remotes" \
    "Cloudflared       : $(command -v cloudflared >/dev/null 2>&1 && echo 'Siap' || echo 'Tidak terpasang')"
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
  echo "${C_BOLD}--- Log terakhir lumapos-web (40 baris) ---${C_RESET}"
  docker logs --tail 40 lumapos-web 2>/dev/null || true
  if [[ -f /var/log/lumapos-backup.log ]]; then
    echo ""
    echo "${C_BOLD}--- Log terakhir backup (/var/log/lumapos-backup.log) ---${C_RESET}"
    tail -n 20 /var/log/lumapos-backup.log
  fi
}

docker_tunnel() {
  command -v cloudflared >/dev/null 2>&1 || {
    echo "${C_ERR}[ERROR] cloudflared belum terpasang di VPS ini.${C_RESET}"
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
  local bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
  local current active ret_info
  current="$(crontab -l 2>/dev/null || true)"
  active="$(printf '%s\n' "$current" | grep -E 'lumapos-auto-backup|/scripts/backup-lumapos\.sh' || true)"
  ret_info="$(python3 -B -m scripts.daily_backup config "$bdir" get | python3 -c "import json,sys; d=json.load(sys.stdin); print(f\"Hapus > {d['retention_days']} hari, min {d['keep_min']} set\" + (', + snapshot' if d['prune_snapshots'] else ''))")"
  draw_box "JADWAL & AUTO-HAPUS BACKUP LAMA" "$C_ACCENT" \
    "Jadwal Cron       : $([[ -n "$active" ]] && echo "${C_OK}AKTIF${C_RESET}" || echo "${C_DIM}Belum terpasang${C_RESET}")" \
    "Retensi Otomatis  : $ret_info"
  [[ -n "$active" ]] && printf '  %s%s%s\n' "$C_DIM" "$active" "$C_RESET"
  echo "  [1] Pasang / Ubah jadwal backup harian + retensi otomatis"
  echo "  [2] Atur kebijakan hapus backup otomatis saja"
  echo "  [3] Bersihkan backup lama sekarang"
  echo "  [4] Nonaktifkan jadwal backup LumaPOS"
  echo "  [0] Kembali"
  read -r -p "Pilihan [0-4]: " ch
  case "${ch:-0}" in
    1)
      read -r -p "Jam backup (0-23, default 2 untuk 02:00): " hr; hr="${hr:-2}"
      read -r -p "Menit (0-59, default 0): " mn; mn="${mn:-0}"
      docker_configure_retention "$bdir"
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
      echo "${C_OK}[✓] Jadwal cron dipasang:${C_RESET} $newline"
      ;;
    2) docker_configure_retention "$bdir" ;;
    3) docker_prune_manual "$bdir" ;;
    4)
      { printf '%s\n' "$current" | grep -Ev 'lumapos-auto-backup|/scripts/backup-lumapos\.sh' || true; } | crontab -
      echo "${C_OK}[✓] Jadwal backup LumaPOS dihapus dari crontab.${C_RESET}"
      ;;
  esac
}

docker_reset() {
  local bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
  local sub="${POS_ARGS[1]:-}"
  draw_box "PERINGATAN · RESET DATA LUMAPOS" "$C_WARN" \
    "Operasi ini mengosongkan seluruh toko, pengguna, produk, stok," \
    "transaksi, jurnal akuntansi, dan unggahan foto toko." \
    "Arsip cadangan ($bdir) TIDAK PERNAH dihapus."

  if [[ "$LUMAPOS_DRY_RUN" == "1" ]]; then
    echo "${C_INFO}[DRY-RUN] Simulasi Reset Data LumaPOS:${C_RESET}"
    echo "  Mode [1] Reset Data Aplikasi : Backup opsional -> stop web -> DROP/CREATE schema public ->"
    echo "                                 replay db/init/01..34 + role RLS -> kosongkan uploads ->"
    echo "                                 rotasi AUTH_SECRET (.env.local & Super Admin tetap) -> start web."
    echo "  Mode [2] Reset Pabrik Total  : Backup opsional -> hapus container/volume, uploads, .env.local."
    echo "  Folder backup                : TIDAK PERNAH dihapus."
    return 0
  fi

  local db_user db_name counts=""
  db_user="$(read_env_val POSTGRES_USER)"; db_user="${db_user:-lumapos}"
  db_name="$(read_env_val POSTGRES_DB)"; db_name="${db_name:-lumapos_db}"
  if [[ -f .env.local ]]; then
    counts="$(dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -qAt -c "SELECT format('%s pengguna · %s usaha · %s cabang · %s produk · %s nota · %s jurnal', (SELECT count(*) FROM public.app_users), (SELECT count(*) FROM public.businesses), (SELECT count(*) FROM public.outlets), (SELECT count(*) FROM public.products), (SELECT count(*) FROM public.orders), (SELECT count(*) FROM public.journal_entries));" 2>/dev/null || true)"
    [[ -n "$counts" ]] && echo "  Data aktif saat ini: $counts"
  fi

  local choice=""
  case "$sub" in
    data|1) choice="1" ;;
    factory|pabrik|2) choice="2" ;;
    safe|3) choice="3" ;;
    *)
      echo ""
      echo "  [1] Reset Data Aplikasi (Rekomendasi — Kosongkan semua data, .env.local & Super Admin tetap)"
      echo "  [2] Reset Pabrik Total  (Hapus container, volume & .env.local -> kembali sebelum install)"
      [[ -f reset.sh ]] && echo "  [3] Reset Aman Bertahap (Gunakan reset.sh bervolume paralel)"
      echo "  [0] Batal"
      read -r -p $'\nPilihan: ' choice
      ;;
  esac

  case "${choice:-0}" in
    0|q|Q) echo "Reset dibatalkan."; return 0 ;;
    3)
      release_lock
      bash reset.sh check
      read -r -p "Lanjutkan \`bash reset.sh apply\` sekarang? [y/N]: " ans
      [[ "$ans" =~ ^[yY] ]] && bash reset.sh apply
      return 0
      ;;
    1)
      [[ -f .env.local ]] || { echo "${C_ERR}[ERROR] .env.local tidak ditemukan.${C_RESET}"; return 1; }
      [[ ! -e .git/lumapos-restore.pending ]] || { echo "${C_ERR}[ERROR] Restore belum selesai.${C_RESET}"; return 1; }
      if [[ "$LUMAPOS_NON_INTERACTIVE" != "1" ]]; then
        read -r -p "Ketik persis 'RESET DATA' untuk mengosongkan semua data aplikasi: " phrase
        [[ "$phrase" == "RESET DATA" ]] || { echo "Konfirmasi tidak cocok. Reset dibatalkan."; return 0; }
      fi
      if [[ "$LUMAPOS_SKIP_BACKUP" != "1" ]]; then
        local b_ans="y"
        [[ "$LUMAPOS_NON_INTERACTIVE" != "1" ]] && read -r -p "Buat backup pengaman sebelum reset? [Y/n]: " b_ans
        if [[ "${b_ans:-y}" =~ ^[yY] ]]; then
          release_lock
          run_step "Backup pengaman sebelum reset" bash scripts/backup-lumapos.sh
        fi
      fi
      echo "${C_ACCENT}[1/5]${C_RESET} Menghentikan layanan web..."
      run_step "Menghentikan lumapos-web" dc stop lumapos-web
      dc up -d --wait lumapos-db >/dev/null

      echo "${C_ACCENT}[2/5]${C_RESET} Mengosongkan skema database & membangun ulang tabel kosong..."
      dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 >/dev/null <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='${db_name}' AND pid <> pg_backend_pid();
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
GRANT ALL ON SCHEMA public TO CURRENT_USER;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER DATABASE "${db_name}" SET timezone TO 'Asia/Jakarta';
SQL
      local sql_files
      sql_files="$(python3 - <<'PY'
from pathlib import Path
for f in sorted(Path('db/init').glob('*.sql'), key=lambda p: int(p.name.split('-')[0])):
    print(f)
PY
)"
      while IFS= read -r sf; do
        [[ -n "$sf" ]] || continue
        dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 < "$sf" >/dev/null
      done <<< "$sql_files"
      echo "  ${C_OK}[✓]${C_RESET} Skema SQL awal dipasang ulang"

      echo "${C_ACCENT}[3/5]${C_RESET} Memulihkan hak akses 3 role RLS & memeriksa kekosongan data..."
      dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 < db/admin/auth-role.sql >/dev/null
      dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 < db/admin/runtime-roles.sql >/dev/null
      local rows
      rows="$(python3 - <<'PY'
from pathlib import Path
files = sorted((Path('db/init')).glob('*.sql'), key=lambda p: int(p.name.split('-')[0]))
post14 = [f for f in files if int(f.name.split('-')[0]) >= 15]
print(', '.join(f"({int(f.name.split('-')[0])}, '{f.name}')" for f in post14))
PY
)"
      if [[ -n "$rows" ]]; then
        dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -v ON_ERROR_STOP=1 >/dev/null <<SQL
BEGIN;
CREATE TABLE IF NOT EXISTS public.lumapos_deployments (version integer PRIMARY KEY, filename text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON public.lumapos_deployments FROM PUBLIC;
INSERT INTO public.lumapos_deployments(version, filename) VALUES ${rows} ON CONFLICT (version) DO NOTHING;
COMMIT;
SQL
      fi
      [[ "$(dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -qAt < db/admin/readiness.sql)" == "t" ]] || { echo "${C_ERR}[ERROR] readiness.sql gagal.${C_RESET}"; return 1; }
      [[ "$(dc exec -T lumapos-db psql -U "$db_user" -d "$db_name" -X -qAt < db/admin/ledger-review.sql)" == "0|0|0|0|0" ]] || { echo "${C_ERR}[ERROR] ledger-review.sql gagal.${C_RESET}"; return 1; }

      echo "${C_ACCENT}[4/5]${C_RESET} Mengosongkan volume unggahan & merotasi kunci sesi..."
      local vol_name db_img
      vol_name="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app/uploads"}}{{.Name}}{{end}}{{end}}' lumapos-web 2>/dev/null || true)"
      db_img="$(docker inspect -f '{{.Image}}' lumapos-db 2>/dev/null || echo 'postgres:16-alpine')"
      if [[ -n "$vol_name" ]]; then
        docker run --rm --network none --pull never --entrypoint sh -v "${vol_name}:/files" "$db_img" -ec 'find /files -mindepth 1 -delete; chown 1001:1001 /files; chmod 700 /files' >/dev/null
      fi
      python3 - <<'PY'
import re, secrets
from pathlib import Path
p = Path('.env.local')
txt = p.read_text(encoding='utf-8')
nl = '\r\n' if '\r\n' in txt else '\n'
new_val = secrets.token_hex(32)
lines = txt.splitlines()
done = False
for i, l in enumerate(lines):
    if not l.lstrip().startswith('#') and re.match(r'^\s*(?:export\s+)?AUTH_SECRET\s*=', l):
        lines[i] = f'AUTH_SECRET={new_val}'
        done = True
        break
if not done:
    lines.append(f'AUTH_SECRET={new_val}')
p.write_text(nl.join(lines) + nl, encoding='utf-8')
PY
      chmod 600 .env.local

      echo "${C_ACCENT}[5/5]${C_RESET} Menyalakan ulang layanan web..."
      run_step "Menyalakan ulang lumapos-web" dc up -d --no-deps --force-recreate lumapos-web
      wait_health || { echo "${C_ERR}[ERROR] Web belum sehat setelah reset.${C_RESET}"; return 1; }
      draw_box "RESET DATA APLIKASI SELESAI" "$C_OK" \
        "Seluruh data toko, produk, stok, transaksi & unggahan dikosongkan." \
        "Konfigurasi .env.local & akun Super Admin tetap dipertahankan." \
        "Semua sesi login lama otomatis dihentikan."
      ;;
    2)
      if [[ "$LUMAPOS_NON_INTERACTIVE" != "1" ]]; then
        read -r -p "Ketik persis 'RESET PABRIK' untuk menghapus total instalasi: " phrase
        [[ "$phrase" == "RESET PABRIK" ]] || { echo "Konfirmasi tidak cocok. Reset pabrik dibatalkan."; return 0; }
      fi
      if [[ "$LUMAPOS_SKIP_BACKUP" != "1" && -f .env.local ]]; then
        local b_ans="y"
        [[ "$LUMAPOS_NON_INTERACTIVE" != "1" ]] && read -r -p "Buat backup pengaman sebelum reset pabrik? [Y/n]: " b_ans
        if [[ "${b_ans:-y}" =~ ^[yY] ]]; then
          release_lock
          run_step "Backup pengaman sebelum reset pabrik" bash scripts/backup-lumapos.sh
        fi
      fi
      run_step "Menghapus container & volume Docker LumaPOS" dc down -v --rmi local
      rm -rf .env.local .next uploads
      draw_box "RESET PABRIK SELESAI" "$C_OK" \
        "Database, volume, unggahan & .env.local telah dibersihkan." \
        "Folder backup ($bdir) tetap aman."
      if [[ "$LUMAPOS_NON_INTERACTIVE" != "1" ]]; then
        read -r -p "Jalankan Install Baru sekarang? [Y/n]: " inst_now
        [[ "${inst_now:-y}" =~ ^[yY] ]] && docker_install
      fi
      ;;
  esac
}

docker_uninstall() {
  local bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
  draw_box "UNINSTALL LUMAPOS (AMAN & BERTAHAP)" "$C_WARN" \
    "Catatan: Folder backup ($bdir) TIDAK PERNAH dihapus otomatis."
  read -r -p "Hentikan & hapus container Docker LumaPOS (data tetap aman)? [y/N]: " ans
  [[ "$ans" =~ ^[yY] ]] || { echo "Uninstall dibatalkan."; return 0; }
  run_step "Menghentikan & menghapus container" dc down
  read -r -p "Hapus JUGA volume database, uploads, dan .env.local? [y/N]: " purge
  if [[ "$purge" =~ ^[yY] ]]; then
    read -r -p "Ketik persis 'HAPUS DATA' untuk konfirmasi: " phrase
    if [[ "$phrase" == "HAPUS DATA" ]]; then
      run_step "Menghapus volume database & image lokal" dc down -v --rmi local
      rm -f .env.local
      echo "${C_OK}[✓] Volume database, image lokal, dan .env.local dihapus.${C_RESET}"
    else
      echo "Konfirmasi tidak cocok. Data persisten tetap aman."
    fi
  else
    echo "${C_OK}[✓] Container dihentikan. Data database dan .env.local tetap dipertahankan.${C_RESET}"
  fi
}

case "$CMD" in
  install) docker_install ;;
  apply-env) docker_apply_env "$([[ "$LUMAPOS_REBUILD" == "1" ]] && echo rebuild || echo fast)" ;;
  update)
    case "${POS_ARGS[1]:-}" in
      menu) docker_update_menu ;;
      env) docker_apply_env "$([[ "$LUMAPOS_REBUILD" == "1" ]] && echo rebuild || echo fast)" ;;
      env-build|rebuild) docker_apply_env rebuild ;;
      ""|full) docker_update ;;
      *) echo "${C_ERR}[ERROR] Sub-perintah update tidak dikenal: '${POS_ARGS[1]}'. Gunakan full, env, env-build, atau menu.${C_RESET}" >&2; exit 1 ;;
    esac
    ;;
  start|restart) run_step "Menyalakan ulang container LumaPOS" dc up -d && run_step "Memulai ulang lumapos-web" dc restart lumapos-web && wait_health && echo "${C_OK}[✓] Web aktif (:3200).${C_RESET}" ;;
  stop) run_step "Menghentikan container LumaPOS" dc stop ;;
  backup) RCLONE_REMOTE="${RCLONE_REMOTE:-}" run_step "Backup data (DB + uploads + SHA-256)" bash scripts/backup-lumapos.sh ;;
  backups) docker_backups ;;
  restore) exec bash restore.sh "${POS_ARGS[@]:1}" ;;
  doctor|status) docker_doctor ;;
  audit) docker_audit "${POS_ARGS[1]:-}" ;;
  logs) docker_logs ;;
  tunnel) docker_tunnel ;;
  schedule) docker_schedule ;;
  reset) docker_reset ;;
  uninstall) docker_uninstall ;;
  "")
    while true; do
      clear_screen
      status_txt="${C_WARN}○ Siaga${C_RESET}"
      if curl -fsS --max-time 1 http://127.0.0.1:3200/api/health 2>/dev/null | grep -q '"connected"'; then
        status_txt="${C_OK}● Aktif (:3200)${C_RESET}"
      elif [[ ! -f .env.local ]]; then
        status_txt="${C_DIM}○ Belum Terpasang${C_RESET}"
      fi
      rev="$(git rev-parse --short HEAD 2>/dev/null || echo '-')"
      bdir="${BACKUP_DIR:-$HOME/lumapos-backups}"
      bcount=0
      [[ -d "$bdir" ]] && bcount="$(find "$bdir" -maxdepth 1 -name 'lumapos-db-*.sql.gz' 2>/dev/null | wc -l | tr -d ' ')"
      ret_days="$(python3 -B -m scripts.daily_backup config "$bdir" get 2>/dev/null | python3 -c "import json,sys; print(json.load(sys.stdin)['retention_days'])" 2>/dev/null || echo 14)"
      cron_txt="${C_DIM}○ Belum diatur${C_RESET}"
      if crontab -l 2>/dev/null | grep -Eq 'lumapos-auto-backup|/scripts/backup-lumapos\.sh'; then
        cron_txt="${C_OK}● Terjadwal${C_RESET}"
      fi

      draw_box "LUMAPOS · MANAJER 1-PINTU (${rev})" "$C_ACCENT" \
        "Sistem : linux (docker)   |  Web   : $status_txt" \
        "Backup : ${bcount} set (auto-hapus >${ret_days}h) |  Cron  : $cron_txt"
      echo ""
      printf '  %s%-35s%s %s%s%s\n' "$C_BOLD" "OPERASI UTAMA" "$C_RESET" "$C_BOLD" "BACKUP & PEMELIHARAAN" "$C_RESET"
      printf '  %-35s %s\n' "[1] Install / Pasang Baru" "[6]  Kelola Backup (Lihat/Hapus)"
      printf '  %-35s %s\n' "[2] Update Aplikasi / Env" "[7]  Restore Backup"
      printf '  %-35s %s\n' "[3] Start / Restart Web" "[8]  Jadwal & Auto-Hapus Backup"
      printf '  %-35s %s\n' "[4] Stop Aplikasi" "[9]  Diagnostik Server (doctor)"
      printf '  %-35s %s\n' "[5] Backup Sekarang" "[10] Audit Produksi (ready)"
      echo ""
      printf '  %s%-35s%s\n' "$C_BOLD" "LANJUTAN & DARURAT" "$C_RESET"
      printf '  %-35s %s\n' "[11] Lihat Log" "[13] Reset Data (Seperti Awal)"
      printf '  %-35s %s\n' "[12] Cloudflare Tunnel" "[14] Uninstall Aman"
      printf '  %s[0]  Keluar%s\n' "$C_DIM" "$C_RESET"
      printf '%s%s%s\n' "$C_ACCENT" "──────────────────────────────────────────────────────────────────" "$C_RESET"
      read -r -p "Pilih menu [0-14]: " choice || exit 0
      echo ""
      case "$choice" in
        1) docker_install || true; pause_menu ;;
        2) docker_update_menu || true; pause_menu ;;
        3) (run_step "Menyalakan ulang container LumaPOS" dc up -d && run_step "Memulai ulang lumapos-web" dc restart lumapos-web && wait_health && echo "${C_OK}[✓] Web aktif (:3200).${C_RESET}") || true; pause_menu ;;
        4) run_step "Menghentikan container LumaPOS" dc stop || true; pause_menu ;;
        5) docker_backup_interactive || true; pause_menu ;;
        6) docker_backups || true; pause_menu ;;
        7) bash restore.sh || true; pause_menu ;;
        8) docker_schedule || true; pause_menu ;;
        9) docker_doctor || true; pause_menu ;;
        10) docker_audit || true; pause_menu ;;
        11) docker_logs || true; pause_menu ;;
        12) docker_tunnel || true; pause_menu ;;
        13) docker_reset || true; pause_menu ;;
        14) docker_uninstall || true; pause_menu ;;
        0|q|Q) exit 0 ;;
        *) echo "${C_WARN}Pilihan tidak valid. Masukkan angka 0 sampai 14.${C_RESET}"; pause_menu ;;
      esac
    done
    ;;
  *)
    echo "Penggunaan: ./lumapos.sh [install|update [full|env|env-build|menu]|apply-env|start|stop|backup|backups|restore|doctor|audit|logs|tunnel|schedule|reset|uninstall] [--rebuild] [--verbose] [--dry-run]" >&2
    exit 1
    ;;
esac
