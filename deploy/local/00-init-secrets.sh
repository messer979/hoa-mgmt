#!/usr/bin/env bash
# Create (or top up) the runtime secrets file OUTSIDE the repo, mode 600.
# Idempotent: existing values are never overwritten or printed.
. "$(dirname "$0")/lib.sh"

umask 077
mkdir -p "$(dirname "$SECRETS_FILE")"
touch "$SECRETS_FILE"
chmod 600 "$SECRETS_FILE"

rand_hex() { od -An -tx1 -N"$1" /dev/urandom | tr -d ' \n'; }

has_key() { grep -q "^$1=" "$SECRETS_FILE"; }
add_key() {
  if has_key "$1"; then
    log "keep  $1"
  else
    printf '%s=%s\n' "$1" "$2" >>"$SECRETS_FILE"
    log "added $1"
  fi
}

STORAGE_DIR_DEFAULT="$HOME/.local/share/hoa-mgmt/storage"

# --- database / PostgREST ---
add_key HOA_AUTHENTICATOR_PASSWORD "$(rand_hex 32)"
add_key HOA_POSTGREST_JWT_SECRET   "$(rand_hex 48)"
add_key HOA_POSTGREST_PORT         "3002"
add_key HOA_PG_HOST                "$PG_CONTAINER"
add_key HOA_DB_NAME                "$HOA_DB"

# --- app runtime ---
add_key HOA_BACKEND              "local"
add_key HOA_POSTGREST_URL        "http://127.0.0.1:3002"
add_key HOA_POSTGREST_ROLE       "hoa_service"
add_key HOA_STORAGE_DIR          "$STORAGE_DIR_DEFAULT"
# New random value => existing (Vercel-issued) sessions are invalidated and
# members sign in again via magic link. To keep sessions, replace this value
# by hand with the production SESSION_SECRET.
add_key SESSION_SECRET           "$(rand_hex 32)"

if ! grep -q '^# app integrations' "$SECRETS_FILE"; then
  cat >>"$SECRETS_FILE" <<'EOF'
# app integrations — fill in by hand (copy from Vercel); never commit.
# RESEND_API_KEY=
# RESEND_FROM_EMAIL=
# RESEND_INBOUND_ADDRESS=
# RESEND_WEBHOOK_SECRET=
# OPENROUTER_API_KEY=
# NEXT_PUBLIC_SITE_URL=
EOF
fi

# shellcheck disable=SC1090
storage_dir="$(set -a; . "$SECRETS_FILE"; printf '%s' "$HOA_STORAGE_DIR")"
mkdir -p -m 700 "$storage_dir/email-attachments"

log "secrets file: $SECRETS_FILE (mode $(stat -c '%a' "$SECRETS_FILE"))"
log "storage dir:  $storage_dir"
