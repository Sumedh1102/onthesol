"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MAX_ALT, MAX_CAPTION } from "@/lib/media";
import { uuid } from "@/lib/validation";
import { assertPermission } from "@/server/auth/guards";
import { refreshPublicPages } from "@/server/cache";
import { deleteMedia, moveMedia, registerMedia, setMediaPublished, updateMediaDetails } from "@/server/services/media";
import { formObject, toActionError, type ActionResult } from "./result";

/**
 * Media Gallery (/admin/media). ADMIN-only: every action checks `media.manage` on the server;
 * the service re-validates uploads against the Blob store before saving them.
 */

const DENIED = "Only an administrator can manage the media gallery.";

function refresh() {
  revalidatePath("/admin/media");
  refreshPublicPages();
}

const dimension = z.coerce.number().int().min(1).max(20_000).nullable().catch(null);
const text = (max: number) => z.string().max(max * 2).nullable().optional().default(null);

const registerSchema = z.object({
  url: z.string().url().max(1000),
  width: dimension,
  height: dimension,
  caption: text(MAX_CAPTION),
  altText: text(MAX_ALT),
  publish: z.boolean(),
});

/** Saves a file the browser just uploaded to Blob storage (called once per file). */
export async function registerMediaAction(input: z.input<typeof registerSchema>): Promise<ActionResult<{ id: string }>> {
  try {
    const admin = await assertPermission("media.manage", DENIED);
    const v = registerSchema.parse(input);
    const row = await registerMedia(v, admin.id);
    refresh();
    return { ok: true, message: "Uploaded.", data: { id: row.id } };
  } catch (err) {
    return toActionError(err);
  }
}

const idSchema = z.object({ mediaId: uuid });

export async function updateMediaAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await assertPermission("media.manage", DENIED);
    const v = idSchema.extend({ caption: z.string().max(MAX_CAPTION, `Keep the caption under ${MAX_CAPTION} characters`), altText: z.string().max(MAX_ALT, `Keep the alternative text under ${MAX_ALT} characters`) }).parse(formObject(formData));
    await updateMediaDetails(v.mediaId, { caption: v.caption, altText: v.altText }, admin.id);
    refresh();
    return { ok: true, message: "Saved." };
  } catch (err) {
    return toActionError(err);
  }
}

export async function setMediaPublishedAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await assertPermission("media.manage", DENIED);
    const v = idSchema.extend({ published: z.enum(["yes", "no"]) }).parse(formObject(formData));
    await setMediaPublished(v.mediaId, v.published === "yes", admin.id);
    refresh();
    return { ok: true, message: v.published === "yes" ? "Published: it now shows on the website." : "Unpublished: it's hidden from the website." };
  } catch (err) {
    return toActionError(err);
  }
}

export async function moveMediaAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await assertPermission("media.manage", DENIED);
    const v = idSchema.extend({ direction: z.enum(["up", "down"]) }).parse(formObject(formData));
    await moveMedia(v.mediaId, v.direction, admin.id);
    refresh();
    return { ok: true };
  } catch (err) {
    return toActionError(err);
  }
}

export async function deleteMediaAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await assertPermission("media.manage", DENIED);
    const { mediaId } = idSchema.parse(formObject(formData));
    await deleteMedia(mediaId, admin.id);
    refresh();
    return { ok: true, message: "Deleted from the gallery and from storage." };
  } catch (err) {
    return toActionError(err);
  }
}
