import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import type { HoaEvent } from "@/lib/types";
import { addEvent, deleteEvent } from "./actions";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const me = await requireUser();
  const isAdmin = me.role === "admin";
  const { data, error } = await createAdminClient()
    .from("events")
    .select("*")
    .order("starts_at", { ascending: true });
  const all = (data ?? []) as HoaEvent[];
  const now = Date.now();
  const upcoming = all.filter((e) => new Date(e.starts_at).getTime() >= now);
  const past = all.filter((e) => new Date(e.starts_at).getTime() < now).reverse();

  const fmt = (iso: string) =>
    new Date(iso).toLocaleString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

  const List = ({ items, muted }: { items: HoaEvent[]; muted?: boolean }) => (
    <ul className="space-y-3">
      {items.map((e) => (
        <li key={e.id} className={`card flex items-start gap-3 ${muted ? "opacity-60" : ""}`}>
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {e.title} <span className="badge ml-1 capitalize">{e.kind}</span>
            </p>
            <p className="text-sm text-muted">
              {fmt(e.starts_at)}
              {e.location ? ` · ${e.location}` : ""}
            </p>
            {e.description && <p className="mt-1 text-sm">{e.description}</p>}
          </div>
          {isAdmin && (
            <form action={deleteEvent}>
              <input type="hidden" name="id" value={e.id} />
              <button className="text-xs text-rose-600 hover:underline">Delete</button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="space-y-8">
      <div>
        <p className="eyebrow">Calendar</p>
        <h1 className="text-3xl font-semibold">Important dates</h1>
      </div>

      {error && (
        <p className="card text-sm text-muted">
          Run migration <code>0010_positions_events.sql</code> to enable the calendar.
        </p>
      )}

      {isAdmin && !error && (
        <section className="card">
          <h2 className="mb-3 text-lg font-semibold">Add a date</h2>
          <form action={addEvent} className="grid grid-cols-1 gap-2 md:grid-cols-6">
            <div className="md:col-span-3">
              <label className="label" htmlFor="title">Title</label>
              <input id="title" name="title" className="input" required />
            </div>
            <div className="md:col-span-2">
              <label className="label" htmlFor="starts_at">Date &amp; time</label>
              <input id="starts_at" name="starts_at" type="datetime-local" className="input" required />
            </div>
            <div>
              <label className="label" htmlFor="kind">Type</label>
              <select id="kind" name="kind" className="input">
                <option value="meeting">Meeting</option>
                <option value="deadline">Deadline</option>
                <option value="social">Social</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div className="md:col-span-3">
              <label className="label" htmlFor="location">Location</label>
              <input id="location" name="location" className="input" />
            </div>
            <div className="md:col-span-3">
              <label className="label" htmlFor="description">Notes</label>
              <input id="description" name="description" className="input" />
            </div>
            <div className="md:col-span-6">
              <button className="btn-primary">Add date</button>
            </div>
          </form>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Upcoming</h2>
        {upcoming.length ? <List items={upcoming} /> : <p className="text-sm text-muted">Nothing scheduled.</p>}
      </section>

      {past.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Past</h2>
          <List items={past} muted />
        </section>
      )}
    </div>
  );
}
