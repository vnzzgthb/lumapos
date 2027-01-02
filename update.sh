#!/usr/bin/env bash
# Update LumaPOS from the only supported production branch.
set -euo pipefail
umask 077
cd "$(dirname "$(realpath "$0")")"
CMD="${1:-update}"
case "$CMD" in
  update|check|verify|ready|launch|rollback|cleanup) ;;
  *) echo 'Gunakan bash update.sh [check|verify|ready|launch|rollback|cleanup]' >&2; exit 2 ;;
esac
exec bash ./lumapos.sh "$CMD"
