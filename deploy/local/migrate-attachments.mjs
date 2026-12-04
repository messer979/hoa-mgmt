#!/usr/bin/env node
// Copy attachment FILES from hosted Supabase Storage (bucket
// "email-attachments") into the local storage dir, for every row in the local
// hoa.public.attachments table. File bytes are not in the SQL dump (only
// storage.objects metadata is), so this step needs network access to Supabase.
//
// Env (local side, from the secrets file):
//   HOA_POSTGREST_URL, HOA_POSTGREST_JWT_SECRET, HOA_POSTGREST_ROLE, HOA_STORAGE_DIR
// Env (source side, supply for this run only — do NOT store in the repo):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// Idempotent: files already present with the expected size are skipped.
// Prints only counts and attachment ids — never file names or contents.
import { createHmac } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

const BUCKET = "email-attachments";

function env(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`missing env ${name}`);
    process.exit(2);
  }
  return v;
}

const restUrl = env("HOA_POSTGREST_URL").replace(/\/+$/, "");
const jwtSecret = env("HOA_POSTGREST_JWT_SECRET");
const role = process.env.HOA_POSTGREST_ROLE || "hoa_service";
const bucketDir = path.join(path.resolve(env("HOA_STORAGE_DIR")), BUCKET);
const sbUrl = env("SUPABASE_URL").replace(/\/+$/, "");
const sbKey = env("SUPABASE_SERVICE_ROLE_KEY");
const dryRun = process.argv.includes("--dry-run");

function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const e = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = e({ alg: "HS256", typ: "JWT" });
  const b = e({ role, iat: now, exp: now + 3600 });
  const s = createHmac("sha256", jwtSecret).update(`${h}.${b}`).digest("base64url");
  return `${h}.${b}.${s}`;
}

function localPath(key) {
  const segs = key.split("/");
  if (!key || path.isAbsolute(key) || segs.some((s) => !s || s === "." || s === "..")) {
    throw new Error("unsafe storage_path");
  }
  const full = path.resolve(bucketDir, key);
  if (!full.startsWith(bucketDir + path.sep)) throw new Error("unsafe storage_path");
  return full;
}

const res = await fetch(`${restUrl}/attachments?select=id,storage_path,size_bytes`, {
  headers: { Authorization: `Bearer ${jwt()}` },
});
if (!res.ok) {
  console.error(`listing attachments failed: HTTP ${res.status}`);
  process.exit(1);
}
const rows = await res.json();
const stats = { total: rows.length, copied: 0, skipped: 0, missing: 0, failed: 0, sizeMismatch: 0 };
const problems = [];

await fs.mkdir(bucketDir, { recursive: true, mode: 0o700 });

for (const row of rows) {
  try {
    const dest = localPath(row.storage_path);
    const st = await fs.stat(dest).catch(() => null);
    if (st && (row.size_bytes == null || st.size === Number(row.size_bytes))) {
      stats.skipped++;
      continue;
    }
    if (dryRun) {
      stats.copied++;
      continue;
    }
    const enc = row.storage_path.split("/").map(encodeURIComponent).join("/");
    const r = await fetch(`${sbUrl}/storage/v1/object/${BUCKET}/${enc}`, {
      headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` },
    });
    if (r.status === 400 || r.status === 404) {
      stats.missing++;
      problems.push(`${row.id}: not found in Supabase storage (HTTP ${r.status})`);
      continue;
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (row.size_bytes != null && buf.length !== Number(row.size_bytes)) {
      stats.sizeMismatch++;
      problems.push(`${row.id}: size ${buf.length} != recorded ${row.size_bytes} (kept)`);
    }
    await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o750 });
    const tmp = `${dest}.part-${process.pid}`;
    await fs.writeFile(tmp, buf, { mode: 0o640 });
    await fs.rename(tmp, dest);
    stats.copied++;
  } catch (e) {
    stats.failed++;
    problems.push(`${row.id}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

console.log(JSON.stringify({ dryRun, ...stats }));
for (const p of problems) console.log(`  ${p}`);
process.exit(stats.failed || stats.missing ? 1 : 0);
