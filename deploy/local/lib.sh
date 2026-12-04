# shellcheck shell=bash
# Shared settings for deploy/local/*.sh. Sourced, not executed.
#
# Everything here talks to the ALREADY-RUNNING Postgres container via
# `docker exec`; nothing creates, stops, or recreates that container or its
# volume. All HOA objects live in a separate database + roles.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"

PG_CONTAINER="${HOA_PG_CONTAINER:-creighton-db-db-1}"
PG_SUPERUSER="${HOA_PG_SUPERUSER:-postgres}"
HOA_DB="${HOA_DB_NAME:-hoa}"
CREIGHTON_DB="${HOA_CREIGHTON_DB:-creighton}"
SECRETS_FILE="${HOA_SECRETS_FILE:-$HOME/.config/hoa-mgmt/local.env}"
BACKUP_ROOT="${HOA_BACKUP_ROOT:-$HOME/backups/hoa-migration}"

# HOA tables in foreign-key dependency order (parents first).
HOA_TABLES=(profiles topics emails votes topic_messages attachments)
# Created locally but intentionally NOT imported (transient magic-link hashes).
HOA_SKIPPED_TABLES=(auth_tokens)

log() { printf '[hoa-local] %s\n' "$*" >&2; }
die() { printf '[hoa-local] ERROR: %s\n' "$*" >&2; exit 1; }

# psql as superuser inside the running container. Pass -d <db> as needed.
psql_su() {
  docker exec -i "$PG_CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U "$PG_SUPERUSER" "$@"
}

require_container() {
  local state
  state="$(docker inspect -f '{{.State.Status}}' "$PG_CONTAINER" 2>/dev/null || true)"
  [[ "$state" == "running" ]] || die "container $PG_CONTAINER is not running (state: ${state:-missing})"
  docker exec "$PG_CONTAINER" pg_isready -q -U "$PG_SUPERUSER" || die "postgres in $PG_CONTAINER is not ready"
}

load_secrets() {
  [[ -f "$SECRETS_FILE" ]] || die "secrets file $SECRETS_FILE missing; run deploy/local/00-init-secrets.sh"
  local perms
  perms="$(stat -c '%a' "$SECRETS_FILE")"
  [[ "$perms" == "600" || "$perms" == "400" ]] || die "$SECRETS_FILE must be mode 600 (is $perms)"
  set -a
  # shellcheck disable=SC1090
  . "$SECRETS_FILE"
  set +a
}

db_exists() {
  [[ "$(psql_su -d postgres -Atc "select 1 from pg_database where datname = '$1'")" == "1" ]]
}
