#!/usr/bin/env bash
# One-shot: secrets -> backup -> roles/db/schema -> PostgREST -> import -> verify.
#   bash deploy/local/migrate-all.sh /path/to/db_cluster-....backup.gz
set -euo pipefail
d="$(cd "$(dirname "$0")" && pwd)"
dump="${1:?usage: $0 <dump.sql.gz>}"
bash "$d/00-init-secrets.sh"
bash "$d/10-backup.sh"
bash "$d/20-bootstrap-db.sh"
bash "$d/25-postgrest-up.sh"
bash "$d/30-import-dump.sh" "$dump"
bash "$d/40-verify.sh"
