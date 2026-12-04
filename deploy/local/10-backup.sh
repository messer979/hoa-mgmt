#!/usr/bin/env bash
# Read-only backups taken BEFORE any change: cluster globals (roles), the
# existing creighton database, and the hoa database if it already exists.
# Output goes outside the repo, mode 700/600.
. "$(dirname "$0")/lib.sh"
require_container

umask 077
ts="$(date -u +%Y%m%dT%H%M%SZ)"
dir="$BACKUP_ROOT/$ts"
mkdir -p -m 700 "$dir"

db_exists "$CREIGHTON_DB" || die "expected database '$CREIGHTON_DB' not found; set HOA_CREIGHTON_DB"

log "globals (roles) -> $dir/globals.sql"
docker exec "$PG_CONTAINER" pg_dumpall -U "$PG_SUPERUSER" --globals-only >"$dir/globals.sql"

log "$CREIGHTON_DB -> $dir/$CREIGHTON_DB.dump"
docker exec "$PG_CONTAINER" pg_dump -U "$PG_SUPERUSER" -Fc "$CREIGHTON_DB" >"$dir/$CREIGHTON_DB.dump"

if db_exists "$HOA_DB"; then
  log "$HOA_DB -> $dir/$HOA_DB.dump"
  docker exec "$PG_CONTAINER" pg_dump -U "$PG_SUPERUSER" -Fc "$HOA_DB" >"$dir/$HOA_DB.dump"
fi

# Prove the archives are readable (lists TOC; prints only entry counts).
for f in "$dir"/*.dump; do
  n="$(docker exec -i "$PG_CONTAINER" pg_restore -l <"$f" | grep -vc '^;' || true)"
  [[ "$n" =~ ^[1-9][0-9]*$ ]] || die "backup $(basename "$f") failed verification"
  log "verified $(basename "$f"): $n TOC entries, $(stat -c '%s' "$f") bytes"
done
printf '%s\n' "$dir"
