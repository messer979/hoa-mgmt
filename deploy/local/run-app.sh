#!/usr/bin/env bash
# Build and/or start the Next.js app against the local stack, with env loaded
# from the secrets file outside the repo (nothing is written to .env files).
#
#   deploy/local/run-app.sh build    # next build
#   deploy/local/run-app.sh start    # next start on 127.0.0.1:3100 (default)
#   deploy/local/run-app.sh dev      # next dev (http://localhost works with Secure cookies)
. "$(dirname "$0")/lib.sh"
load_secrets
[[ "${HOA_BACKEND:-}" == "local" ]] || die "HOA_BACKEND must be 'local' in $SECRETS_FILE"

cd "$REPO_ROOT"
host="${HOA_APP_HOST:-127.0.0.1}"
port="${HOA_APP_PORT:-3100}"
case "${1:-start}" in
  build) exec npx next build ;;
  start) exec npx next start -H "$host" -p "$port" ;;
  dev)   exec npx next dev -H "$host" -p "$port" ;;
  *)     die "usage: $0 build|start|dev" ;;
esac
