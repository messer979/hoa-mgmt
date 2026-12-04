# HOA Board

Next.js + Supabase app to run HOA board discussions and votes. Members can
**Affirm / Reject / Abstain** on topics. Admins create topics, manage the
roster, and run a dedicated **Inbox** of inbound emails so they can record a
**proxy vote** on a member's behalf with full provenance.

Inbound + outbound email is handled by **Resend** (one-click integration on
Vercel's marketplace). Inbound mail flows through a Svix-signed webhook into a
Supabase Postgres table that powers the Inbox UI.

## Auth model

Per-user **email magic-link** sign-in:

1. Admin pre-creates members from `/members` (just name + email, no password).
2. Member visits `/login`, enters their email.
3. If the email matches a profile, we generate a single-use, 30-minute token
   (stored hashed) and email a sign-in link via Resend.
4. Clicking the link verifies the token and sets a signed session cookie
   (`hoa_session` = `<profile_id>.<HMAC>`) that lasts **1 year** and slides
   on every request — active users effectively never re-authenticate.
5. Admin status comes from `profiles.role`. Rotating `SESSION_SECRET`
   invalidates every existing session.

The app talks to Supabase using the **service-role key** server-side only. RLS
is enabled with no policies (anon = denied), so the anon key is unused.

## Stack

- Next.js 15 (App Router, RSC, server actions)
- Supabase Postgres (no Supabase Auth)
- Resend (`resend` SDK for outbound, Resend Inbound for inbound, Svix-signed)
- Tailwind CSS

## Setup

### 1. Supabase

1. Create a project at https://supabase.com.
2. SQL editor → paste `supabase/migrations/0001_initial.sql` → Run.
3. Copy the **service-role key** (Settings → API) into `SUPABASE_SERVICE_ROLE_KEY`.

### 2. Resend (via Vercel Marketplace — recommended)

1. Vercel project → **Integrations → Browse Marketplace → Resend → Add**.
   Auto-injects `RESEND_API_KEY`.
2. Resend → **Domains** → add a sending domain and complete DNS.
3. **Inbound** → create an inbound address (e.g.
   `board@inbound.yourhoa.example`) with destination webhook
   `https://<your-vercel-domain>/api/webhooks/inbound-email`.
4. Copy the webhook signing secret into `RESEND_WEBHOOK_SECRET`.
5. Set `RESEND_INBOUND_ADDRESS` so outbound announcements use it as Reply-To.

### 3. Environment variables

Copy `.env.example` to `.env.local`:

| Var | What |
|---|---|
| `SESSION_SECRET` | Random 32+ byte string used to sign session cookies. |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | Used by every server query and the webhook. |
| `RESEND_API_KEY` | Auto-set by the Vercel integration. |
| `RESEND_FROM_EMAIL` | e.g. `board@yourhoa.example`. |
| `RESEND_INBOUND_ADDRESS` | e.g. `board@inbound.yourhoa.example`. |
| `RESEND_WEBHOOK_SECRET` | Svix signing secret from the Resend webhook. |
| `NEXT_PUBLIC_SITE_URL` | e.g. `https://board.yourhoa.example`. |

### 4. Run

```bash
npm install
npm run dev
```

Open http://localhost:3000, enter `APP_PASSWORD`, then add yourself as the
first admin. Subsequent members are added from `/members`.

Deploy by pushing to GitHub and importing the repo into Vercel; set the env
vars above.

## Local deployment (LAN server, self-hosted Postgres)

Set `HOA_BACKEND=local` to run without hosted Supabase. The app keeps the same
PostgREST query builder for every DB call; only the endpoint and auth change.
Attachments move from Supabase Storage to a local directory.

```
Next.js (127.0.0.1:3100)
  ├─ PostgREST "hoa-local-hoa-postgrest-1" (127.0.0.1:3002, JWT required, no anon role)
  │     └─ shared Postgres container creighton-db-db-1 → database `hoa` (separate)
  └─ $HOA_STORAGE_DIR/email-attachments/<storage_path>
```

Isolation from the existing NFP/Creighton stack:

- Its Postgres container is reused via `docker exec` only; it is never stopped,
  recreated, or reconfigured, and its volume is untouched.
- HOA data is in its own database `hoa` (owner `hoa_owner`), with
  `CONNECT` revoked from `PUBLIC`.
- Roles: `hoa_owner` (NOLOGIN, owns tables), `hoa_service` (NOLOGIN, DML only,
  BYPASSRLS like Supabase's `service_role`), `hoa_authenticator` (LOGIN,
  NOINHERIT, can only `SET ROLE hoa_service`). None is superuser, and none can
  create databases or roles.
- A separate PostgREST container in its own compose project (`hoa-local`),
  bound to loopback, joins the existing `creighton-db_default` network only to
  reach Postgres. The Creighton PostgREST on :3001 is not touched.
- Runtime secrets live in `~/.config/hoa-mgmt/local.env` (mode 600, outside
  git). The app mints short-lived HS256 JWTs from `HOA_POSTGREST_JWT_SECRET`.

### Migrate

```bash
# all steps, in order (each script is idempotent and can also be run alone)
bash deploy/local/migrate-all.sh /path/to/db_cluster-....backup.gz
```

| Step | Script | Side effects |
|---|---|---|
| 0 | `00-init-secrets.sh` | Creates/tops up `~/.config/hoa-mgmt/local.env` (600) and the storage dir (700). Never overwrites or prints values. |
| 1 | `10-backup.sh` | Read-only `pg_dumpall --globals-only`, `pg_dump -Fc creighton` (and `hoa` if present) into `~/backups/hoa-migration/<UTC ts>/` (700). |
| 2 | `20-bootstrap-db.sh` | Creates roles `hoa_owner`/`hoa_service`/`hoa_authenticator` and database `hoa`, then applies `sql/schema.sql`. |
| 3 | `25-postgrest-up.sh` | `docker compose -p hoa-local up -d` for the HOA PostgREST, then asserts unauthenticated requests get 401. |
| 4 | `30-import-dump.sh <dump>` | Streams the dump and extracts **only** the `COPY public.{profiles,topics,emails,votes,topic_messages,attachments}` blocks from the `postgres` database section, then loads them in one FK-ordered transaction and compares row counts with the dump. It never loads roles, `auth.*`, `storage.*`, other apps, or `public.auth_tokens`. It refuses to run if HOA tables already hold rows unless `HOA_IMPORT_REPLACE=1` is set. |
| 5 | `40-verify.sh` | Read-only: DB list, Creighton health, HOA roles/ACLs/RLS/FKs, row counts, orphan checks, PostgREST 401 and authenticated counts, attachment file coverage. |

Then copy the attachment **files**. They are not in the SQL dump, which holds
only `storage.objects` metadata, so this step pulls them from Supabase Storage
using the service-role key for that run only:

```bash
set -a; . ~/.config/hoa-mgmt/local.env; set +a
export SUPABASE_URL=https://YOUR-PROJECT.supabase.co
read -rs SUPABASE_SERVICE_ROLE_KEY && export SUPABASE_SERVICE_ROLE_KEY
node deploy/local/migrate-attachments.mjs --dry-run
node deploy/local/migrate-attachments.mjs
unset SUPABASE_SERVICE_ROLE_KEY
```

### Run the app

1. Fill in `RESEND_*`, `OPENROUTER_API_KEY` and `NEXT_PUBLIC_SITE_URL` in
   `~/.config/hoa-mgmt/local.env` (copy them from Vercel).
2. `SESSION_SECRET` is freshly generated, so members must sign in again.
   Paste the production value instead if you want to keep existing sessions.
3. Build and start:

```bash
npm ci
bash deploy/local/run-app.sh build
bash deploy/local/run-app.sh start     # 127.0.0.1:3100 (HOA_APP_HOST / HOA_APP_PORT to change)
```

Session cookies are `Secure` in production. Over plain `http://<lan-ip>`
the browser will not store them, so serve through a TLS reverse proxy, or use
`http://localhost` on the server itself. The Resend inbound webhook must also
reach `/api/webhooks/inbound-email` over a public HTTPS URL. Neither of those
is configured by these scripts.

### Rollback

The hosted Supabase project is not modified by any of this. Setting
`HOA_BACKEND=supabase` (or unsetting it) restores the original behavior. To remove
the local stack: `docker compose -p hoa-local down` (HOA PostgREST only), then
as Postgres superuser `drop database hoa; drop role hoa_authenticator, hoa_service, hoa_owner;`.

## Data model

- `profiles` — board roster, `role: member|admin`. Admins manage from `/members`.
- `topics` — `title`, `description`, `status (open|closed|passed|failed)`,
  optional `closes_at`.
- `votes` — `(topic_id, voter_id)` unique, `choice`,
  `source ∈ {web,email,admin_proxy}`, `voted_by` (admin who recorded a proxy),
  `email_id` (provenance back to the inbound email).
- `emails` — full inbound archive: from/to, subject, plain + HTML body, raw
  Svix payload, `matched_profile_id`, `topic_id`, `processed`.

## Inbox flow

1. Member replies to an announcement.
2. Resend Inbound POSTs the parsed email to
   `/api/webhooks/inbound-email`. The route Svix-verifies and stores it.
3. The webhook auto-matches:
   - sender → `profiles.email` (case-insensitive),
   - subject (stripped of `Re:` / `Fwd:`) → `topics.title`.
4. An admin opens **Inbox**, picks the email, confirms the auto-guessed
   choice (parsed from the body for `yes` / `no` / `abstain`-ish words), and
   clicks **Record proxy vote**:
   - upserts a `votes` row for the matched member with `source='email'`,
     `email_id` set, `voted_by` = the admin,
   - marks the email `processed = true`.
