import Link from "next/link";
import { getCurrentProfile } from "@/lib/auth";

export async function Nav() {
  const me = await getCurrentProfile();
  const isAdmin = me?.role === "admin";
  const name = me?.full_name ?? me?.email ?? "";

  const links = [
    { href: "/", label: "Home" },
    { href: "/topics", label: "Topics" },
    { href: "/events", label: "Calendar" },
    { href: "/attachments", label: "Files" },
    ...(isAdmin
      ? [
          { href: "/inbox", label: "Inbox" },
          { href: "/members", label: "Members" },
        ]
      : []),
  ];

  return (
    <header className="sticky top-0 z-20 border-b border-border bg-bg/85 backdrop-blur">
      <div className="max-w-5xl mx-auto px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link href="/" className="flex items-center gap-2 font-display text-lg font-semibold">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-bg text-sm">H</span>
          HOA Board
        </Link>
        <nav className="flex items-center gap-1 text-sm">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="rounded-md px-2.5 py-1.5 text-muted hover:bg-accent-soft hover:text-fg transition"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className="text-muted hidden sm:inline">{name}{isAdmin ? " · admin" : ""}</span>
          <form action="/auth/signout" method="post">
            <button className="btn">Sign out</button>
          </form>
        </div>
      </div>
    </header>
  );
}
