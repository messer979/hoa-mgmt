import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function contentDisposition(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]+/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  await requireUser();
  const { id } = await params;

  const supabase = createAdminClient();
  const { data: att } = await supabase
    .from("attachments")
    .select("id,storage_path,filename,content_type")
    .eq("id", id)
    .maybeSingle();
  if (!att) return NextResponse.json({ error: "not found" }, { status: 404 });

  const bucket = supabase.storage.from("email-attachments");

  if (supabase.backend === "local") {
    // No signed-URL service locally: stream the bytes through this
    // (already auth-checked) route, always as a download.
    const { data: blob, error } = await bucket.download(att.storage_path);
    if (error || !blob) {
      console.error("download: local storage read failed", error?.message);
      return NextResponse.json({ error: "file unavailable" }, { status: 404 });
    }
    return new NextResponse(blob.stream(), {
      status: 200,
      headers: {
        "Content-Type": att.content_type || "application/octet-stream",
        "Content-Length": String(blob.size),
        "Content-Disposition": contentDisposition(att.filename || "download.bin"),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  }

  const { data: signed, error } = await bucket.createSignedUrl(att.storage_path, 60, {
    download: att.filename,
  });
  if (error || !signed?.signedUrl) {
    console.error("download: createSignedUrl failed", error);
    return NextResponse.json({ error: "signing failed" }, { status: 500 });
  }
  return NextResponse.redirect(signed.signedUrl, { status: 302 });
}
