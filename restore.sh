#!/usr/bin/env bash
# LumaPOS daily recovery. Share the maintenance lock with update.sh.
set -euo pipefail
umask 077
if [[ -n ${BACKUP_DIR:-} && $BACKUP_DIR != /* ]]; then
  export BACKUP_DIR="$PWD/$BACKUP_DIR"
fi
cd "$(dirname "$(realpath "$0")")"
exec 9> .git/lumapos-update.lock
flock -n 9 || { echo 'Backup, update atau restore lain sedang berjalan.' >&2; exit 1; }
exec python3 -B restore.py "$@"
