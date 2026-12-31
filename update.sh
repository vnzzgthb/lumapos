#!/usr/bin/env bash
# Update LumaPOS from the only supported production branch.
set -euo pipefail
umask 077
cd "$(dirname "$(realpath "$0")")"
case "${1:-update}" in
  update|check|verify|ready|launch|rollback|cleanup) ;;
  *) echo 'Gunakan bash update.sh [check|verify|ready|launch|rollback|cleanup]' >&2; exit 2 ;;
esac
exec 9> .git/lumapos-update.lock
flock -n 9 || { echo 'Backup, update atau restore lain sedang berjalan.' >&2; exit 1; }
[[ ! -e .git/lumapos-restore.pending ]] || { echo 'Restore belum selesai. Periksa bash restore.sh rollback dahulu.' >&2; exit 1; }
if [[ ${1:-update} == update ]]; then
  case "$(git remote get-url origin)" in
    https://github.com/vnzzgthb/lumapos|https://github.com/vnzzgthb/lumapos.git|git@github.com:vnzzgthb/lumapos.git|ssh://git@github.com/vnzzgthb/lumapos.git) ;;
    *) echo 'Periksa origin. Hanya vnzzgthb/lumapos di GitHub yang diizinkan.' >&2; exit 1 ;;
  esac
  [[ $(git branch --show-current) == main ]] || { echo 'Pindah ke main terlebih dulu.' >&2; exit 1; }
  git -c core.fileMode=false diff --quiet HEAD -- || { echo 'Ada perubahan lokal. Update dibatalkan tanpa reset.' >&2; exit 1; }
  git fetch -q --no-tags origin refs/heads/main
  git merge-base --is-ancestor HEAD FETCH_HEAD || { echo 'Riwayat main berbeda. Tidak ada reset.' >&2; exit 1; }
  git -c core.fileMode=false merge --ff-only --no-overwrite-ignore FETCH_HEAD
  [[ $(git rev-parse HEAD) == "$(git rev-parse FETCH_HEAD)" ]] || exit 1
fi
exec python3 -B update.py "${1:-update}"
