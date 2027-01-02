#!/usr/bin/env bash
# Backup harian Docker. Lihat README untuk cron, rclone dan pemulihan.
set -euo pipefail
umask 077

BACKUP_DIR="${BACKUP_DIR:-$HOME/lumapos-backups}"
DB_CONTAINER="${DB_CONTAINER:-lumapos-db}"
WEB_CONTAINER="${WEB_CONTAINER:-lumapos-web}"
DB_USER="${DB_USER:-lumapos}"
DB_NAME="${DB_NAME:-lumapos_db}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"

fail() {
  echo "[$(date -Iseconds)] Backup GAGAL. $1" >&2
  exit 1
}

[[ ! -L $BACKUP_DIR ]] || fail 'Folder cadangan tidak boleh berupa symlink.'

# Baca kebijakan retensi dari $BACKUP_DIR/.lumapos-backup.conf jika ada dan env belum disetel
CONF_FILE="$BACKUP_DIR/.lumapos-backup.conf"
if [[ -f $CONF_FILE && ! -L $CONF_FILE ]]; then
  while IFS='=' read -r k v; do
    k="${k//[[:space:]]/}"
    v="${v//[[:space:]]/}"
    case "$k" in
      RETENTION_DAYS) [[ -z "${RETENTION_DAYS+x}" && $v =~ ^[0-9]+$ ]] && RETENTION_DAYS="$v" ;;
      KEEP_MIN_BACKUPS) [[ -z "${KEEP_MIN_BACKUPS+x}" && $v =~ ^[0-9]+$ ]] && KEEP_MIN_BACKUPS="$v" ;;
      PRUNE_UPDATE_SNAPSHOTS) [[ -z "${PRUNE_UPDATE_SNAPSHOTS+x}" && $v =~ ^(true|false)$ ]] && PRUNE_UPDATE_SNAPSHOTS="$v" ;;
    esac
  done < "$CONF_FILE"
fi

RETENTION_DAYS="${RETENTION_DAYS:-14}"
KEEP_MIN_BACKUPS="${KEEP_MIN_BACKUPS:-1}"
PRUNE_UPDATE_SNAPSHOTS="${PRUNE_UPDATE_SNAPSHOTS:-false}"

[[ $RETENTION_DAYS =~ ^[1-9][0-9]{0,5}$ ]] || fail 'RETENTION_DAYS harus berupa bilangan positif (1–999999).'
[[ $KEEP_MIN_BACKUPS =~ ^[1-9][0-9]{0,2}$ ]] || fail 'KEEP_MIN_BACKUPS harus berupa bilangan positif (1–999).'
[[ $PRUNE_UPDATE_SNAPSHOTS =~ ^(true|false)$ ]] || fail 'PRUNE_UPDATE_SNAPSHOTS harus true atau false.'

mkdir -p -- "$BACKUP_DIR"
BACKUP_DIR="$(realpath -- "$BACKUP_DIR")"
cd "$(dirname "$(realpath "$0")")/.."

# Same lock as update.sh and restore.sh. Also serialize copies using the same destination.
if [[ -d .git ]]; then
  exec 9>> .git/lumapos-update.lock
  flock -n 9 || fail 'Backup, update atau restore lain sedang berjalan.'
  [[ ! -e .git/lumapos-restore.pending ]] || fail 'Restore sebelumnya belum selesai.'
fi
exec 8< "$BACKUP_DIR"
flock -n 8 || fail 'Folder cadangan sedang dipakai backup lain.'

stamp="$(date +%Y-%m-%d_%H%M)"
db="lumapos-db-$stamp.sql.gz"
uploads="lumapos-uploads-$stamp.tar.gz"
manifest="lumapos-$stamp.sha256"
for name in "$db" "$uploads" "$manifest"; do
  [[ ! -e $BACKUP_DIR/$name && ! -L $BACKUP_DIR/$name ]] || fail "Waktu $stamp sudah digunakan. Coba lagi menit berikutnya."
done
stage="$(mktemp -d "$BACKUP_DIR/.daily-XXXXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 1' HUP INT TERM

echo "[$(date -Iseconds)] Mulai backup LumaPOS $stamp."
docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" --no-owner --no-acl 2>"$stage/db.err" \
  | gzip -9 >"$stage/$db" || fail 'Dump PostgreSQL gagal. Periksa container, akses dan ruang disk.'
docker exec "$WEB_CONTAINER" tar -czf - -C /app uploads >"$stage/$uploads" 2>"$stage/web.err" \
  || fail 'Arsip unggahan gagal. Periksa container web, volume /app/uploads dan ruang disk.'

[[ ! -s $stage/web.err ]] || fail 'Ada peringatan saat membaca unggahan. Coba lagi ketika tidak ada unggahan aktif.'

python3 -B -m scripts.daily_backup publish "$stage" "$stamp" || fail 'Pasangan cadangan tidak diterbitkan.'
echo "[$(date -Iseconds)] SQL, unggahan dan SHA-256 tersimpan di $BACKUP_DIR untuk $stamp."

if [[ -n $RCLONE_REMOTE ]]; then
  command -v rclone >/dev/null || fail 'rclone tidak ditemukan. Salinan lokal tetap tersedia.'
  for name in "$manifest" "$uploads" "$db"; do
    rclone copy "$BACKUP_DIR/$name" "$RCLONE_REMOTE" --immutable 2>"$stage/rclone.err" \
      || fail "Pengiriman $name gagal. Salinan lokal tetap tersedia. Retensi ditunda."
  done
  echo "[$(date -Iseconds)] Ketiga berkas terkirim melalui rclone."
fi

python3 -B -m scripts.daily_backup prune "$BACKUP_DIR" "$stamp" "$RETENTION_DAYS" "$KEEP_MIN_BACKUPS" "$PRUNE_UPDATE_SNAPSHOTS" \
  || fail 'Cadangan tersimpan tetapi rotasi lokal bermasalah.'
echo "[$(date -Iseconds)] Backup LumaPOS selesai. Periksa dengan bash restore.sh verify $stamp"
