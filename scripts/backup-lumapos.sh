#!/usr/bin/env bash
# ==============================================================================
# LumaPOS Automated Daily Backup (PostgreSQL + Uploads) + Optional Off-Site Sync
# ==============================================================================
# Cara pasang di VPS (jalan tiap jam 02:00):
#   chmod +x ~/lumapos/scripts/backup-lumapos.sh
#   crontab -e
#   0 2 * * * /root/lumapos/scripts/backup-lumapos.sh >> /var/log/lumapos-backup.log 2>&1
#
# Opsional backup off-site ke Google Drive / S3 via rclone:
#   0 2 * * * RCLONE_REMOTE="gdrive:lumapos-backups" /root/lumapos/scripts/backup-lumapos.sh >> /var/log/lumapos-backup.log 2>&1
# ==============================================================================

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-$HOME/lumapos-backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
DB_CONTAINER="${DB_CONTAINER:-lumapos-db}"
WEB_CONTAINER="${WEB_CONTAINER:-lumapos-web}"
DB_USER="${DB_USER:-lumapos}"
DB_NAME="${DB_NAME:-lumapos_db}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"

STAMP="$(date +%Y-%m-%d_%H%M)"
mkdir -p "$BACKUP_DIR"

DB_FILE="$BACKUP_DIR/lumapos-db-${STAMP}.sql.gz"
UPLOADS_FILE="$BACKUP_DIR/lumapos-uploads-${STAMP}.tar.gz"

echo "[$(date -Iseconds)] Mulai backup LumaPOS..."

# 1. Dump PostgreSQL 16 (terkompresi gzip)
docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" --no-owner --no-acl | gzip -9 > "$DB_FILE"
echo "[$(date -Iseconds)] Database tersimpan: $DB_FILE ($(du -h "$DB_FILE" | cut -f1))"

# 2. Arsipkan file upload (foto produk, logo struk, selfie shift)
if docker ps --format '{{.Names}}' | grep -qx "$WEB_CONTAINER"; then
  docker exec "$WEB_CONTAINER" tar -czf - -C /app uploads 2>/dev/null > "$UPLOADS_FILE" || true
  echo "[$(date -Iseconds)] Uploads tersimpan: $UPLOADS_FILE ($(du -h "$UPLOADS_FILE" | cut -f1))"
fi

# 3. Hapus backup lokal lebih lama dari RETENTION_DAYS (default 14 hari)
find "$BACKUP_DIR" -type f \( -name "lumapos-db-*.sql.gz" -o -name "lumapos-uploads-*.tar.gz" \) -mtime +"$RETENTION_DAYS" -delete

# 4. Sinkronisasi off-site via rclone jika dikonfigurasi
if [[ -n "$RCLONE_REMOTE" ]]; then
  if command -v rclone >/dev/null 2>&1; then
    rclone copy "$DB_FILE" "$RCLONE_REMOTE"
    [[ -s "$UPLOADS_FILE" ]] && rclone copy "$UPLOADS_FILE" "$RCLONE_REMOTE"
    echo "[$(date -Iseconds)] Upload off-site selesai ke $RCLONE_REMOTE"
  else
    echo "[$(date -Iseconds)] PERINGATAN: RCLONE_REMOTE diset tetapi rclone belum terpasang."
  fi
fi

echo "[$(date -Iseconds)] Backup LumaPOS selesai."
