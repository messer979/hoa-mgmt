#!/usr/bin/env bash
# Import HOA rows from the Supabase cluster dump into the local hoa DB.
#
#   deploy/local/30-import-dump.sh /path/to/db_cluster-....backup.gz
#
# - Reads ONLY the COPY blocks for public.{profiles,topics,emails,votes,
#   topic_messages,attachments} in the source database section (default
#   "postgres"). Roles, auth.*, storage.*, other apps and public.auth_tokens
#   are never loaded.
# - Extracted rows live in a private mktemp dir that is deleted on exit.
# - Single transaction, FK-ordered; constraints stay enforced, so any
#   referential problem aborts the whole import with nothing written.
# - Refuses to run if HOA tables already contain rows unless
#   HOA_IMPORT_REPLACE=1 (then truncates inside the same transaction; take a
#   backup with 10-backup.sh first).
# - Prints only table names, column names and row counts — never row data.
. "$(dirname "$0")/lib.sh"

DUMP="${1:-}"
SOURCE_DB="${HOA_DUMP_SOURCE_DB:-postgres}"
[[ -n "$DUMP" && -r "$DUMP" ]] || die "usage: $0 <dump.sql[.gz]>"

require_container
db_exists "$HOA_DB" || die "database $HOA_DB missing; run 20-bootstrap-db.sh first"

umask 077
work="$(mktemp -d "${TMPDIR:-/tmp}/hoa-import.XXXXXX")"
trap 'rm -rf "$work"' EXIT

log "extracting HOA COPY blocks from section '$SOURCE_DB' (other data is discarded)"
case "$DUMP" in
  *.gz) reader=(gzip -dc -- "$DUMP") ;;
  *)    reader=(cat -- "$DUMP") ;;
esac
"${reader[@]}" | awk -v db="$SOURCE_DB" -v tables="${HOA_TABLES[*]}" -v outdir="$work" \
  -f "$HERE/extract-copy.awk"

[[ -s "$work/dbs.txt" ]] && log "database sections in dump: $(sort "$work/dbs.txt" | paste -sd, -)"

# ---- sanity: exactly one block per table --------------------------------
fail=0
while IFS=$'\t' read -r t blocks rows; do
  if [[ "$blocks" != "1" ]]; then
    log "table $t: found $blocks COPY blocks (expected exactly 1)"; fail=1
  fi
done <"$work/summary.tsv"
((fail == 0)) || die "dump layout unexpected; nothing imported"

# ---- sanity: every dump column exists locally ---------------------------
for t in "${HOA_TABLES[@]}"; do
  hdr="$(head -n1 "$work/$t.copy")"
  dump_cols="$(sed -E 's/^COPY [^(]*\(([^)]*)\) FROM stdin;$/\1/' <<<"$hdr" | tr -d ' "' | tr ',' '\n' | sort)"
  local_cols="$(psql_su -d "$HOA_DB" -Atc \
    "select column_name from information_schema.columns where table_schema='public' and table_name='$t'" | sort)"
  missing="$(comm -23 <(printf '%s\n' "$dump_cols") <(printf '%s\n' "$local_cols"))"
  if [[ -n "$missing" ]]; then
    log "table $t: dump has columns not in local schema: $(paste -sd, - <<<"$missing")"; fail=1
  fi
  extra="$(comm -13 <(printf '%s\n' "$dump_cols") <(printf '%s\n' "$local_cols"))"
  [[ -z "$extra" ]] || log "table $t: local-only columns (will take defaults): $(paste -sd, - <<<"$extra")"
done
((fail == 0)) || die "schema mismatch; update deploy/local/sql/schema.sql deliberately, nothing imported"

# ---- refuse to clobber ---------------------------------------------------
existing="$(psql_su -d "$HOA_DB" -Atc "select coalesce(sum(n),0) from (
  $(printf "select count(*) n from public.%s union all " "${HOA_TABLES[@]}" "${HOA_SKIPPED_TABLES[@]}") select 0) x")"
truncate_sql=""
if [[ "$existing" != "0" ]]; then
  [[ "${HOA_IMPORT_REPLACE:-}" == "1" ]] || die "hoa tables already hold $existing rows; re-run with HOA_IMPORT_REPLACE=1 (after 10-backup.sh) to replace"
  log "HOA_IMPORT_REPLACE=1: truncating existing HOA rows inside the import transaction"
  truncate_sql="truncate $(printf 'public.%s,' "${HOA_TABLES[@]}" "${HOA_SKIPPED_TABLES[@]}" | sed 's/,$//');"
fi

# ---- load ----------------------------------------------------------------
log "loading (single transaction, FK order: ${HOA_TABLES[*]})"
{
  echo 'begin;'
  echo 'set role hoa_owner;'
  echo "set client_min_messages = warning;"
  [[ -z "$truncate_sql" ]] || echo "$truncate_sql"
  for t in "${HOA_TABLES[@]}"; do cat "$work/$t.copy"; done
  echo 'commit;'
} | psql_su -d "$HOA_DB"

psql_su -d "$HOA_DB" -c 'analyze;' -c "notify pgrst, 'reload schema';"

# ---- verify counts against the dump --------------------------------------
printf '%-16s %10s %10s  %s\n' table dump local status >&2
while IFS=$'\t' read -r t blocks rows; do
  got="$(psql_su -d "$HOA_DB" -Atc "select count(*) from public.$t")"
  st=OK; [[ "$got" == "$rows" ]] || { st=MISMATCH; fail=1; }
  printf '%-16s %10s %10s  %s\n' "$t" "$rows" "$got" "$st" >&2
done <"$work/summary.tsv"
((fail == 0)) || die "row count mismatch"
log "import complete"
