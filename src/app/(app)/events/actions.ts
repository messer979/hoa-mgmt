"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";

const KINDS = ["meeting", "deadline", "social", "other"] as const;

export async function addEvent(formData: FormData) {
  const me = await requireAdmin();
  const title = String(formData.get("title") ?? "").trim();
  const starts = String(formData.get("starts_at") ?? "");
  const kindRaw = String(formData.get("kind") ?? "meeting");
  const kind = (KINDS as readonly string[]).includes(kindRaw) ? kindRaw : "other";
  if (!title || !starts) throw new Error("Title and date are required");
  const startsAt = new Date(starts);
  if (Number.isNaN(startsAt.getTime())) throw new Error("Invalid date");

  const { error } = await createAdminClient().from("events").insert({
    title,
    kind,
    starts_at: startsAt.toISOString(),
    location: String(formData.get("location") ?? "").trim() || null,
    description: String(formData.get("description") ?? "").trim() || null,
    created_by: me.id,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/events");
  revalidatePath("/");
}

export async function deleteEvent(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id"));
  const { error } = await createAdminClient().from("events").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/events");
  revalidatePath("/");
}
