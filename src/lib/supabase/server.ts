import { createHmac } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { PostgrestClient } from "@supabase/postgrest-js";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

// Server-side data client. Every DB call in the app goes through
// `createAdminClient().from(...)` (the PostgREST query builder) and every file
// operation through `createAdminClient().storage.from(bucket)`.
//
// Two backends, picked by HOA_BACKEND:
//
//   supabase (default) — hosted Supabase, service-role key. Unchanged behavior.
//   local              — self-hosted PostgREST in front of a dedicated `hoa`
//                        Postgres database (see deploy/local/), plus a local
//                        filesystem directory for attachment storage.
//
// Both backends use the same PostgrestClient query builder, so call sites are
// identical and need no changes.

export type StorageError = { message: string };
type UploadBody = Blob | ArrayBuffer | Uint8Array;

export interface StorageBucket {
  upload(
    objectPath: string,
    body: UploadBody,
    opts?: { contentType?: string; upsert?: boolean },
  ): Promise<{ error: StorageError | null }>;
  remove(paths: string[]): Promise<{ error: StorageError | null }>;
  download(objectPath: string): Promise<{ data: Blob | null; error: StorageError | null }>;
  /** Only supported by the supabase backend; local returns an error. */
  createSignedUrl(
    objectPath: string,
    expiresIn: number,
    opts?: { download?: string },
  ): Promise<{ data: { signedUrl: string } | null; error: StorageError | null }>;
}

export type AdminClient = {
  backend: "supabase" | "local";
  from: PostgrestClient["from"];
  storage: { from(bucket: string): StorageBucket };
};

export function createAdminClient(): AdminClient {
  const backend = (process.env.HOA_BACKEND ?? "supabase").trim().toLowerCase();
  if (backend === "local") return createLocalClient();
  if (backend !== "supabase") {
    throw new Error(`Unknown HOA_BACKEND "${backend}" (expected supabase|local)`);
  }
  return createHostedClient();
}

// ---------------------------------------------------------------------------
// Hosted Supabase
// ---------------------------------------------------------------------------

function createHostedClient(): AdminClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase env vars missing");
  const sb = createSupabaseClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  // Same endpoint + headers supabase-js uses internally for .from().
  const rest = new PostgrestClient(`${url.replace(/\/+$/, "")}/rest/v1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  return {
    backend: "supabase",
    from: rest.from.bind(rest),
    storage: {
      from(bucket: string): StorageBucket {
        const b = sb.storage.from(bucket);
        return {
          async upload(p, body, opts) {
            const { error } = await b.upload(p, body, opts);
            return { error: error ? { message: error.message } : null };
          },
          async remove(paths) {
            const { error } = await b.remove(paths);
            return { error: error ? { message: error.message } : null };
          },
          async download(p) {
            const { data, error } = await b.download(p);
            return { data: data ?? null, error: error ? { message: error.message } : null };
          },
          async createSignedUrl(p, expiresIn, opts) {
            const { data, error } = await b.createSignedUrl(p, expiresIn, opts);
            return {
              data: data?.signedUrl ? { signedUrl: data.signedUrl } : null,
              error: error ? { message: error.message } : null,
            };
          },
        };
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Local: PostgREST + filesystem storage
// ---------------------------------------------------------------------------

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (required when HOA_BACKEND=local)`);
  return v;
}

// PostgREST authenticates with an HS256 JWT whose `role` claim it SET ROLEs
// to. We mint a short-lived one from the shared secret instead of keeping a
// non-expiring "service key" around.
let cachedJwt: { token: string; exp: number; key: string } | null = null;

function serviceJwt(secret: string, role: string): string {
  const now = Math.floor(Date.now() / 1000);
  const cacheKey = `${role}:${secret.length}`;
  if (cachedJwt && cachedJwt.key === cacheKey && cachedJwt.exp - now > 300) {
    return cachedJwt.token;
  }
  const exp = now + 3600;
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = enc({ alg: "HS256", typ: "JWT" });
  const body = enc({ role, iat: now, exp });
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  const token = `${head}.${body}.${sig}`;
  cachedJwt = { token, exp, key: cacheKey };
  return token;
}

function createLocalClient(): AdminClient {
  const url = requireEnv("HOA_POSTGREST_URL").replace(/\/+$/, "");
  const secret = requireEnv("HOA_POSTGREST_JWT_SECRET");
  const role = process.env.HOA_POSTGREST_ROLE || "hoa_service";
  const gatewayKey = process.env.HOA_DB_GATEWAY_KEY;
  const storageRoot = path.resolve(requireEnv("HOA_STORAGE_DIR"));

  const rest = new PostgrestClient(url, {
    headers: {
      Authorization: "Bearer " + serviceJwt(secret, role),
      ...(gatewayKey ? { "X-Hoa-Db-Key": gatewayKey } : {}),
    },
  });
  return {
    backend: "local",
    from: rest.from.bind(rest),
    storage: { from: (bucket: string) => localBucket(storageRoot, bucket) },
  };
}

function localBucket(root: string, bucket: string): StorageBucket {
  if (!/^[a-zA-Z0-9._-]+$/.test(bucket) || bucket.startsWith(".")) {
    throw new Error("invalid bucket name");
  }
  const bucketDir = path.join(root, bucket);

  // Map an object key to a path strictly inside the bucket directory.
  const resolve = (key: string): string => {
    if (!key || key.includes("\0") || path.isAbsolute(key)) {
      throw new Error("invalid object path");
    }
    const segs = key.split("/");
    if (segs.some((s) => s === "" || s === "." || s === "..")) {
      throw new Error("invalid object path");
    }
    const full = path.resolve(bucketDir, key);
    if (!full.startsWith(bucketDir + path.sep)) throw new Error("invalid object path");
    return full;
  };
  const err = (e: unknown): StorageError => ({
    message: e instanceof Error ? e.message : String(e),
  });

  return {
    async upload(key, body, opts) {
      try {
        const full = resolve(key);
        const bytes =
          body instanceof Uint8Array
            ? body
            : body instanceof ArrayBuffer
              ? new Uint8Array(body)
              : new Uint8Array(await body.arrayBuffer());
        await fs.mkdir(path.dirname(full), { recursive: true, mode: 0o750 });
        // upsert=false must fail if the object exists (matches Supabase).
        await fs.writeFile(full, bytes, { flag: opts?.upsert ? "w" : "wx", mode: 0o640 });
        return { error: null };
      } catch (e) {
        return { error: err(e) };
      }
    },
    async remove(keys) {
      try {
        for (const k of keys) {
          await fs.rm(resolve(k), { force: true });
        }
        return { error: null };
      } catch (e) {
        return { error: err(e) };
      }
    },
    async download(key) {
      try {
        const buf = await fs.readFile(resolve(key));
        return { data: new Blob([new Uint8Array(buf)]), error: null };
      } catch (e) {
        return { data: null, error: err(e) };
      }
    },
    async createSignedUrl() {
      return {
        data: null,
        error: { message: "signed URLs are not supported by local storage; use download()" },
      };
    },
  };
}
