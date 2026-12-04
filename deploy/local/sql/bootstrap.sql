-- HOA roles + database on the shared Postgres server. Idempotent.
-- Run as superuser against the `postgres` maintenance DB. Expects psql
-- variable :authpw (fed via stdin by 20-bootstrap-db.sh, never on argv).
--
-- Roles:
--   hoa_owner          NOLOGIN. Owns the hoa database and its tables (DDL).
--   hoa_service        NOLOGIN. DML only on hoa tables. BYPASSRLS mirrors
--                      Supabase's service_role (tables keep RLS on, no policies).
--   hoa_authenticator  LOGIN NOINHERIT. PostgREST's connection role; can only
--                      SET ROLE hoa_service after JWT verification.
-- No other database, role or setting is touched.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'hoa_owner') then
    create role hoa_owner nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'hoa_service') then
    create role hoa_service nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'hoa_authenticator') then
    create role hoa_authenticator login noinherit;
  end if;
end
$$;

alter role hoa_owner         nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
alter role hoa_service       nologin nosuperuser nocreatedb nocreaterole noreplication bypassrls;
alter role hoa_authenticator login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls
  connection limit 20;
alter role hoa_authenticator password :'authpw';

grant hoa_service to hoa_authenticator;

select format('create database %I owner hoa_owner encoding %L template template0', :'hoadb', 'UTF8')
where not exists (select 1 from pg_database where datname = :'hoadb')
\gexec

select format('revoke all on database %I from public', :'hoadb') \gexec
select format('grant connect on database %I to hoa_authenticator', :'hoadb') \gexec
