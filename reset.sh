#!/usr/bin/env bash
# Share the maintenance lock with update, backup and restore.
set -euo pipefail
umask 077
cd "$(dirname "$(realpath "$0")")"
exec 9>> .git/lumapos-update.lock
flock -n 9 || { echo 'Pemeliharaan lain sedang berjalan.' >&2; exit 1; }
exec python3 -B reset.py "$@"
