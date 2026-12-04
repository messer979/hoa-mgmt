#!/usr/bin/env bash
# Start (or update) the HOA PostgREST container. Touches only the
# "hoa-local" compose project.
. "$(dirname "$0")/lib.sh"
require_container
load_secrets

compose=(docker compose --env-file "$SECRETS_FILE" -f "$HERE/docker-compose.yml")
"${compose[@]}" up -d
"${compose[@]}" ps

port="${HOA_POSTGREST_PORT:-3002}"
for _ in $(seq 1 20); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/profiles" || true)"
  [[ "$code" == "000" ]] || break
  sleep 1
done
# Without a JWT and with no anon role configured, PostgREST must refuse.
log "unauthenticated GET /profiles -> HTTP $code (expected 401)"
[[ "$code" == "401" ]] || die "unexpected status; check: ${compose[*]} logs hoa-postgrest"
