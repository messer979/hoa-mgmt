import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";

// Migrations 0001-0009 were applied by hand before this runner existed, so
// they are never replayed. Everything from here on runs once, at startup.
const FIRST_MANAGED = "0010";
const LOCK_KEY = 4_815_162_342;

export async function runMigrations(
  connectionString: string,
  dir = path.join(process.cwd(), "supabase", "migrations"),
): Promise<string[]> {
  const files = (await readdir(dir))
    .filter((f) => f.endsWith(".sql") && f >= FIRST_MANAGED)
    .sort();

  const client = new Client({ connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    // Only one app instance migrates at a time; released when we disconnect.
    await client.query("select pg_advisory_lock($1)", [LOCK_KEY]);
    await client.query(`
      create table if not exists public.schema_migrations (
        name       text primary key,
        applied_at timestamptz not null default now()
      );
      alter table public.schema_migrations enable row level security;
    `);
    const { rows } = await client.query("select name from public.schema_migrations");
    const done = new Set(rows.map((r) => r.name as string));

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(dir, file), "utf8");
      try {
        await client.query("begin");
        await client.query(sql);
        await client.query("insert into public.schema_migrations (name) values ($1)", [file]);
        await client.query("commit");
      } catch (e) {
        await client.query("rollback");
        throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
      }
      applied.push(file);
    }

    // Tell PostgREST to pick up new tables and columns.
    if (applied.length) await client.query("notify pgrst, 'reload schema'");
  } finally {
    await client.end();
  }
  return applied;
}
