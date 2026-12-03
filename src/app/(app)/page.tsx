import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import type { EventKind, HoaEvent, Profile, Topic } from "@/lib/types";

export const dynamic = "force-dynamic";

const KIND_STYLE: Record<EventKind, string> = {
  meeting: "bg-accent-soft text-accent",
  deadline: "bg-warm/15 text-warm",
  social: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  other: "bg-muted/15 text-muted",
};

function initials(name: string | null, email: string) {
  const src = (name ?? email).trim();
  const parts = src.split(/\s+/).filter(Boolean);
  const s = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : src.slice(0, 2);
  return s.toUpperCase();
}

function DateChip({ iso }: { iso: string }) {
  const d = new Date(iso);
  return (
    <div className="w-14 shrink-0 overflow-hidden rounded-lg border border-border bg-surface text-center">
      <div className="bg-accent py-0.5 text-[10px] font-semibold uppercase tracking-wider text-bg">
        {d.toLocaleString("en-US", { month: "short" })}
      </div>
      <div className="py-1 font-display text-xl font-semibold leading-none">{d.getDate()}</div>
      <div className="pb-1 text-[10px] text-muted">
        {d.toLocaleString("en-US", { weekday: "short" })}
      </div>
    </div>
  );
}

export default async function LandingPage() {
  const me = await requireUser();
  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();

  const [topicsRes, eventsRes, membersRes] = await Promise.all([
    supabase
      .from("topics")
      .select("id,title,description,status,closes_at,created_at")
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(6),
    supabase
      .from("events")
      .select("*")
      .gte("starts_at", nowIso)
      .order("starts_at", { ascending: true })
      .limit(6),
    supabase
      .from("profiles")
      .select("id,email,full_name,role,position,position_order")
      .order("position_order", { ascending: true })
      .order("full_name", { ascending: true }),
  ]);

  // Tolerate a database that hasn't run migration 0010 yet.
  const eventsReady = !eventsRes.error;
  const events = (eventsRes.data ?? []) as HoaEvent[];
  const topics = (topicsRes.data ?? []) as Pick<
    Topic,
    "id" | "title" | "description" | "status" | "closes_at" | "created_at"
  >[];

  let members = (membersRes.data ?? []) as Profile[];
  if (membersRes.error) {
    const { data } = await supabase
      .from("profiles")
      .select("id,email,full_name,role")
      .order("full_name", { ascending: true });
    members = (data ?? []) as Profile[];
  }

  const ids = topics.map((t) => t.id);
  const tallies: Record<string, number> = {};
  if (ids.length) {
    const { data: votes } = await supabase.from("votes").select("topic_id").in("topic_id", ids);
    for (const v of votes ?? []) tallies[v.topic_id] = (tallies[v.topic_id] ?? 0) + 1;
  }

  const next = events[0];
  const officers = members.filter((m) => m.position);
  const others = members.filter((m) => !m.position);
  const firstName = (me.full_name ?? me.email).split(/\s+/)[0];

  return (
    <div className="space-y-10">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-border bg-accent px-6 py-10 text-bg sm:px-10 sm:py-14">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-16 -top-16 h-72 w-72 rounded-full bg-bg/10 blur-2xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-24 right-24 h-56 w-56 rounded-full bg-warm/30 blur-3xl"
        />
        <div className="relative grid gap-8 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] opacity-80">
              Welcome back, {firstName}
            </p>
            <h1 className="mt-2 max-w-xl font-display text-4xl font-semibold leading-tight sm:text-5xl">
              Our community, organised in one place.
            </h1>
            <p className="mt-3 max-w-lg text-sm opacity-85 sm:text-base">
              {topics.length
                ? `${topics.length} open ${topics.length === 1 ? "discussion needs" : "discussions need"} your attention.`
                : "Nothing is waiting on a vote right now."}
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Link
                href="/topics"
                className="inline-flex items-center rounded-lg bg-bg px-4 py-2 text-sm font-medium text-fg shadow-sm transition hover:opacity-90"
              >
                Review topics
              </Link>
              <Link
                href="/events"
                className="inline-flex items-center rounded-lg border border-bg/40 px-4 py-2 text-sm font-medium transition hover:bg-bg/10"
              >
                View calendar
              </Link>
            </div>
          </div>

          {next && (
            <div className="rounded-2xl border border-bg/25 bg-bg/10 p-4 backdrop-blur md:w-64">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] opacity-80">
                Next up
              </p>
              <p className="mt-1 font-display text-lg font-semibold leading-snug">{next.title}</p>
              <p className="mt-1 text-sm opacity-85">
                {new Date(next.starts_at).toLocaleString("en-US", {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </p>
              {next.location && <p className="text-sm opacity-75">{next.location}</p>}
            </div>
          )}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-5">
        {/* Dates */}
        <section className="lg:col-span-2">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <p className="eyebrow">Calendar</p>
              <h2 className="text-2xl font-semibold">Important dates</h2>
            </div>
            <Link href="/events" className="text-sm text-accent hover:underline">
              All dates
            </Link>
          </div>
          {!eventsReady ? (
            <p className="card text-sm text-muted">
              Run migration <code>0010_positions_events.sql</code> to enable the calendar.
            </p>
          ) : events.length === 0 ? (
            <p className="card text-sm text-muted">No upcoming dates yet.</p>
          ) : (
            <ul className="space-y-3">
              {events.map((e) => (
                <li key={e.id} className="card flex items-start gap-3">
                  <DateChip iso={e.starts_at} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{e.title}</p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${KIND_STYLE[e.kind]}`}
                      >
                        {e.kind}
                      </span>
                    </div>
                    <p className="text-sm text-muted">
                      {new Date(e.starts_at).toLocaleTimeString("en-US", {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                      {e.location ? ` · ${e.location}` : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Ongoing activities */}
        <section className="lg:col-span-3">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <p className="eyebrow">In progress</p>
              <h2 className="text-2xl font-semibold">Ongoing activities</h2>
            </div>
            <Link href="/topics/new" className="btn-primary">
              New topic
            </Link>
          </div>
          {topics.length === 0 ? (
            <p className="card text-sm text-muted">No open topics. Start one to kick off a vote.</p>
          ) : (
            <ul className="space-y-3">
              {topics.map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/topics/${t.id}`}
                    className="card group block transition hover:border-accent/50 hover:shadow-md"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="font-medium group-hover:text-accent">{t.title}</p>
                      <span className="badge shrink-0 text-accent">Open</span>
                    </div>
                    {t.description && (
                      <p className="mt-1 line-clamp-2 text-sm text-muted">{t.description}</p>
                    )}
                    <div className="mt-3 flex items-center gap-4 text-xs text-muted">
                      <span>{tallies[t.id] ?? 0} votes cast</span>
                      {t.closes_at && (
                        <span className="text-warm">
                          Closes{" "}
                          {new Date(t.closes_at).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                          })}
                        </span>
                      )}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Members & positions */}
      <section>
        <div className="mb-3 flex items-end justify-between">
          <div>
            <p className="eyebrow">Who we are</p>
            <h2 className="text-2xl font-semibold">Board &amp; members</h2>
          </div>
          {me.role === "admin" && (
            <Link href="/members" className="text-sm text-accent hover:underline">
              Manage roster
            </Link>
          )}
        </div>

        {officers.length > 0 && (
          <ul className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {officers.map((m) => (
              <li key={m.id} className="card flex flex-col items-center py-6 text-center">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-accent font-display text-lg font-semibold text-bg">
                  {initials(m.full_name, m.email)}
                </span>
                <p className="mt-3 font-medium">{m.full_name ?? m.email}</p>
                <p className="text-sm text-accent">{m.position}</p>
              </li>
            ))}
          </ul>
        )}

        {others.length > 0 && (
          <ul className="card grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {others.map((m) => (
              <li key={m.id} className="flex items-center gap-3">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
                  {initials(m.full_name, m.email)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{m.full_name ?? m.email}</span>
                  <span className="block text-xs text-muted">{m.role === "admin" ? "Admin" : "Member"}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {members.length === 0 && <p className="card text-sm text-muted">No members yet.</p>}
      </section>
    </div>
  );
}
