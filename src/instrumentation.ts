// Next.js calls register() once when the server starts.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const url = process.env.HOA_MIGRATE_DATABASE_URL;
    if (!url) {
      console.warn("migrate: HOA_MIGRATE_DATABASE_URL not set, skipping migrations");
      return;
    }
    const { runMigrations } = await import("./lib/migrate");
    const applied = await runMigrations(url);
    console.log(
      applied.length ? `migrate: applied ${applied.join(", ")}` : "migrate: schema up to date",
    );
  }
}
