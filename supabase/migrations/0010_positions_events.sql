-- Board positions on profiles + a simple events calendar for the landing page.

alter table public.profiles
  add column if not exists position text,
  add column if not exists position_order int not null default 100;

create table if not exists public.events (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  description text,
  location    text,
  kind        text not null default 'meeting'
              check (kind in ('meeting','deadline','social','other')),
  starts_at   timestamptz not null,
  ends_at     timestamptz,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists events_starts_idx on public.events(starts_at);

alter table public.events enable row level security;

-- Self-hosted PostgREST: let the app's role use the new table.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'hoa_service') then
    grant select, insert, update, delete on public.events to hoa_service;
  end if;
end $$;
