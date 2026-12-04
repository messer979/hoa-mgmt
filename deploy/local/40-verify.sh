#!/usr/bin/env bash
# Read-only verification of the local HOA stack AND of the untouched
# creighton database. Prints only names, attributes, counts and HTTP codes.
. "$(dirname "$0")/lib.sh"
require_container
load_secrets

section() { printf '\n== %s\n' "$*"; }

section "server"
docker inspect -f '{{.Name}} status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}n/a{{end}} started={{.State.StartedAt}}' "$PG_CONTAINER"
psql_su -d postgres -Atc "select 'databases: ' || string_agg(datname, ', ' order by datname) from pg_database where not datistemplate"

section "creighton (must be unchanged)"
psql_su -d "$CREIGHTON_DB" -Atc "select 'public tables: ' || count(*) from pg_tables where schemaname='public'"
psql_su -d "$CREIGHTON_DB" -Atc "select 'live rows (est, analyzed): ' || coalesce(sum(n_live_tup),0) from pg_stat_user_tables"
psql_su -d "$CREIGHTON_DB" -Atc "select 'hoa roles holding creighton table privs: ' || count(*) from information_schema.role_table_grants where grantee like 'hoa\_%'"
psql_su -d postgres -Atc "select 'hoa_authenticator CONNECT on $CREIGHTON_DB (via PUBLIC default): ' || has_database_privilege('hoa_authenticator', '$CREIGHTON_DB', 'CONNECT')"
printf 'creighton postgrest :3001 GET / -> HTTP %s\n' \
  "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3001/ || true)"

section "hoa roles"
psql_su -d postgres -Atc "select rolname || ' login=' || rolcanlogin || ' inherit=' || rolinherit || ' super=' || rolsuper || ' createdb=' || rolcreatedb || ' createrole=' || rolcreaterole || ' bypassrls=' || rolbypassrls from pg_roles where rolname like 'hoa\_%' order by 1"
psql_su -d postgres -Atc "select 'members of hoa_service: ' || coalesce(string_agg(m.rolname, ', '), '-') from pg_auth_members am join pg_roles r on r.oid = am.roleid join pg_roles m on m.oid = am.member where r.rolname = 'hoa_service'"

section "hoa database"
psql_su -d postgres -Atc "select 'owner=' || pg_get_userbyid(datdba) || ' acl=' || coalesce(datacl::text, '(default)') from pg_database where datname = '$HOA_DB'"
psql_su -d "$HOA_DB" -Atc "select format('%-16s rls=%s', c.relname, c.relrowsecurity) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by 1"
psql_su -d "$HOA_DB" -Atc "select 'foreign keys: ' || count(*) from pg_constraint where contype='f' and connamespace='public'::regnamespace"
psql_su -d "$HOA_DB" -Atc "select 'hoa_service privileges: ' || string_agg(distinct privilege_type, ',') from information_schema.role_table_grants where grantee='hoa_service'"

section "hoa row counts"
for t in "${HOA_TABLES[@]}" "${HOA_SKIPPED_TABLES[@]}"; do
  printf '%-16s %s\n' "$t" "$(psql_su -d "$HOA_DB" -Atc "select count(*) from public.$t")"
done

section "hoa referential integrity (orphans; all must be 0)"
psql_su -d "$HOA_DB" -At <<'SQL'
select 'votes→topics           ' || count(*) from votes v left join topics t on t.id=v.topic_id where t.id is null;
select 'votes→profiles         ' || count(*) from votes v left join profiles p on p.id=v.voter_id where p.id is null;
select 'topic_messages→topics  ' || count(*) from topic_messages m left join topics t on t.id=m.topic_id where t.id is null;
select 'attachments→emails     ' || count(*) from attachments a left join emails e on e.id=a.email_id where a.email_id is not null and e.id is null;
SQL

section "hoa postgrest"
port="${HOA_POSTGREST_PORT:-3002}"
printf 'no JWT   GET /profiles -> HTTP %s (expect 401)\n' \
  "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/profiles" || true)"
hdr="$(mktemp)"; trap 'rm -f "$hdr"' EXIT
node -e '
  const c = require("node:crypto"); const now = Math.floor(Date.now()/1000);
  const e = o => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = e({alg:"HS256",typ:"JWT"}), b = e({role: process.env.HOA_POSTGREST_ROLE || "hoa_service", iat: now, exp: now + 120});
  const s = c.createHmac("sha256", process.env.HOA_POSTGREST_JWT_SECRET).update(h + "." + b).digest("base64url");
  process.stdout.write("Authorization: Bearer " + h + "." + b + "." + s + "\n");
' >"$hdr"
for t in "${HOA_TABLES[@]}"; do
  range="$(curl -s -o /dev/null -D - -H @"$hdr" -H 'Prefer: count=exact' \
    "http://127.0.0.1:$port/$t?select=id&limit=1" | tr -d '\r' | awk -F': ' 'tolower($1)=="content-range"{print $2}' || true)"
  printf 'with JWT %-16s content-range=%s\n' "$t" "${range:-<none>}"
done

section "attachment files"
dir="$HOA_STORAGE_DIR/email-attachments"
files="$( (find "$dir" -type f 2>/dev/null || true) | wc -l)"
rows="$(psql_su -d "$HOA_DB" -Atc 'select count(*) from public.attachments')"
printf 'storage dir files=%s  attachments rows=%s  (%s)\n' "$files" "$rows" \
  "$([[ "$files" -ge "$rows" ]] && echo 'files present' || echo 'FILES MISSING: run migrate-attachments.mjs')"
