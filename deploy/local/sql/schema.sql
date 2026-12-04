-- HOA schema for the local `hoa` database. Idempotent.
-- Run as superuser connected to the hoa DB; objects are created as hoa_owner.
--
-- Mirrors supabase/schema.sql (migrations 0001..0009) with Supabase-only
-- pieces removed:
--   - no pgcrypto extension (gen_random_uuid() is core since PG13)
--   - no storage.buckets row (attachments live on the local filesystem)
--   - no topic_messages backfill (data comes from the dump verbatim)

set role hoa_owner;

create table if not exists public.profiles (
  id          uuid primary key default gen_random_uuid(),
  email       text not null unique,
  full_name   text,
  role        text not null default 'member' check (role in ('admin','member')),
  created_at  timestamptz not null default now()
);
-- Legacy compatibility for older Supabase dumps. The current app does not use
-- this field, but retaining it lets us import historical profile rows safely.
alter table public.profiles add column if not exists unit_number text;
alter table public.profiles enable row level security;

create table if not exists public.topics (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  description text,
  status      text not null default 'open'
              check (status in ('open','closed','passed','failed')),
  created_by  uuid references public.profiles(id) on delete set null,
  closes_at   timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists topics_status_idx on public.topics(status);
alter table public.topics enable row level security;

create table if not exists public.emails (
  id                  uuid primary key default gen_random_uuid(),
  message_id          text unique,
  from_email          text not null,
  from_name           text,
  to_email            text,
  subject             text,
  body_text           text,
  body_html           text,
  topic_id            uuid references public.topics(id) on delete set null,
  matched_profile_id  uuid references public.profiles(id) on delete set null,
  processed           boolean not null default false,
  raw                 jsonb,
  received_at         timestamptz not null default now()
);
create index if not exists emails_received_idx  on public.emails(received_at desc);
create index if not exists emails_processed_idx on public.emails(processed);
alter table public.emails
  add column if not exists in_reply_to    text,
  add column if not exists references_ids text[],
  add column if not exists is_outbound    boolean not null default false;
create index if not exists emails_in_reply_to_idx on public.emails(in_reply_to);
alter table public.emails
  add column if not exists ai_summary            text,
  add column if not exists ai_suggested_vote     text,
  add column if not exists ai_suggested_topic_id uuid references public.topics(id) on delete set null,
  add column if not exists ai_confidence         numeric,
  add column if not exists ai_reasoning          text,
  add column if not exists ai_model              text,
  add column if not exists ai_processed_at       timestamptz,
  add column if not exists ai_input              jsonb;
alter table public.emails drop constraint if exists emails_ai_suggested_vote_check;
alter table public.emails add  constraint emails_ai_suggested_vote_check
  check (ai_suggested_vote is null
         or ai_suggested_vote in ('affirm','reject','abstain','none'));
alter table public.emails enable row level security;

create table if not exists public.votes (
  id         uuid primary key default gen_random_uuid(),
  topic_id   uuid not null references public.topics(id) on delete cascade,
  voter_id   uuid not null references public.profiles(id) on delete cascade,
  choice     text not null check (choice in ('affirm','reject','abstain')),
  source     text not null default 'web',
  voted_by   uuid references public.profiles(id) on delete set null,
  email_id   uuid references public.emails(id) on delete set null,
  notes      text,
  created_at timestamptz not null default now(),
  unique (topic_id, voter_id)
);
create index if not exists votes_topic_idx on public.votes(topic_id);
alter table public.votes drop constraint if exists votes_source_check;
alter table public.votes add  constraint votes_source_check
  check (source in ('web','email','admin_proxy','ai'));
alter table public.votes enable row level security;

create table if not exists public.topic_messages (
  id                uuid primary key default gen_random_uuid(),
  topic_id          uuid not null references public.topics(id) on delete cascade,
  author_profile_id uuid references public.profiles(id) on delete set null,
  body_text         text not null,
  body_html         text,
  source            text not null check (source in ('email','web')),
  email_id          uuid references public.emails(id) on delete set null,
  created_at        timestamptz not null default now()
);
create index if not exists topic_messages_topic_idx
  on public.topic_messages(topic_id, created_at);
create unique index if not exists topic_messages_email_uniq
  on public.topic_messages(email_id) where email_id is not null;
alter table public.topic_messages
  add column if not exists author_email  text,
  add column if not exists author_name   text,
  add column if not exists extracted     boolean not null default false,
  add column if not exists original_date timestamptz;
alter table public.topic_messages enable row level security;

create table if not exists public.auth_tokens (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  consumed_at timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists auth_tokens_token_hash_idx on public.auth_tokens(token_hash);
create index if not exists auth_tokens_profile_idx    on public.auth_tokens(profile_id);
alter table public.auth_tokens enable row level security;

create table if not exists public.attachments (
  id           uuid primary key default gen_random_uuid(),
  email_id     uuid references public.emails(id) on delete set null,
  topic_id     uuid references public.topics(id) on delete set null,
  storage_path text not null,
  filename     text not null,
  content_type text,
  size_bytes   bigint,
  received_at  timestamptz not null default now()
);
create index if not exists attachments_topic_idx    on public.attachments(topic_id);
create index if not exists attachments_email_idx    on public.attachments(email_id);
create index if not exists attachments_received_idx on public.attachments(received_at desc);
alter table public.attachments enable row level security;

-- Board positions and calendar events (supabase/migrations/0010).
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

-- ---------------------------------------------------------------------------
-- Privileges: hoa_service gets DML only; nobody else gets anything.
-- ---------------------------------------------------------------------------
revoke all on schema public from public;
grant usage on schema public to hoa_service;
revoke all on all tables in schema public from public;
grant select, insert, update, delete on all tables in schema public to hoa_service;
alter default privileges for role hoa_owner in schema public
  grant select, insert, update, delete on tables to hoa_service;

reset role;

-- Ask a running PostgREST to reload its schema cache (no-op if none listening).
notify pgrst, 'reload schema';
