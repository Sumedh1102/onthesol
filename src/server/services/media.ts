import "server-only";
import { del, head } from "@vercel/blob";
import { and, asc, desc, eq, max, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { mediaItems, type MediaItem } from "@/server/db/schema";
import { cleanText, isGalleryPathname, MAX_ALT, MAX_CAPTION, maxBytesFor, mediaKindOf, type MediaKindValue } from "@/lib/media";
import { audit } from "@/server/audit";
import { DomainError } from "@/server/errors";

/**
 * Media gallery storage. Files are uploaded by the administrator's browser straight to Vercel
 * Blob (persistent cloud storage) with a short-lived client token from /admin/media/upload; then
 * `registerMedia` checks the file really is in our store (`head`, with the server's token),
 * re-validates its type and size, and records it here. Published items appear on the website.
 */

/** True when the Blob store is connected (BLOB_READ_WRITE_TOKEN set). */
export function isMediaStorageConfigured(): boolean {
  return !!process.env.BLOB_READ_WRITE_TOKEN?.trim();
}

/**
 * Every Blob call passes the read-write token explicitly. On Vercel the SDK otherwise prefers
 * OIDC with BLOB_STORE_ID, which can name a different (e.g. private) store than the public one
 * the gallery uploads to.
 */
export function blobToken() {
  return process.env.BLOB_READ_WRITE_TOKEN?.trim() || undefined;
}

function assertStorage() {
  if (!isMediaStorageConfigured()) throw new DomainError("Media storage isn't connected yet. Set BLOB_READ_WRITE_TOKEN on the server (see the deployment guide).");
}

export type PublicMediaItem = Pick<MediaItem, "id" | "kind" | "url" | "contentType" | "width" | "height" | "caption" | "altText">;

/** Published items for the website, in the administrator's order. Never throws (an empty gallery hides itself). */
export async function publishedMedia(limit = 60): Promise<PublicMediaItem[]> {
  try {
    return await db
      .select({
        id: mediaItems.id,
        kind: mediaItems.kind,
        url: mediaItems.url,
        contentType: mediaItems.contentType,
        width: mediaItems.width,
        height: mediaItems.height,
        caption: mediaItems.caption,
        altText: mediaItems.altText,
      })
      .from(mediaItems)
      .where(eq(mediaItems.isPublished, true))
      .orderBy(asc(mediaItems.sortOrder), desc(mediaItems.createdAt))
      .limit(limit);
  } catch (err) {
    console.error("[media] couldn't load the gallery", err);
    return [];
  }
}

/** Every item for the admin page, in display order. */
export async function listMedia(): Promise<MediaItem[]> {
  return db.select().from(mediaItems).orderBy(asc(mediaItems.sortOrder), desc(mediaItems.createdAt));
}

export type RegisterMediaInput = {
  url: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  altText: string | null;
  publish: boolean;
};

/** Records an uploaded file after confirming it in the Blob store. New items go to the end of the gallery. */
export async function registerMedia(input: RegisterMediaInput, actorId: string): Promise<MediaItem> {
  assertStorage();
  let blob: Awaited<ReturnType<typeof head>>;
  try {
    blob = await head(input.url, { token: blobToken() });
  } catch {
    throw new DomainError("That upload couldn't be found in media storage. Please upload it again.", "NOT_FOUND", 404);
  }
  if (!isGalleryPathname(blob.pathname)) throw new DomainError("That file wasn't uploaded through the media gallery.");
  const kind = mediaKindOf(blob.contentType);
  if (!kind) {
    await del(blob.url, { token: blobToken() }).catch(() => undefined);
    throw new DomainError("Only JPG, PNG, WebP or AVIF photos and MP4 or WebM videos can be added.");
  }
  if (blob.size <= 0 || blob.size > maxBytesFor(kind)) {
    await del(blob.url, { token: blobToken() }).catch(() => undefined);
    throw new DomainError("That file is too large for the gallery.");
  }
  const dim = (n: number | null) => (n && Number.isInteger(n) && n > 0 && n <= 20_000 ? n : null);
  const [last] = await db.select({ n: max(mediaItems.sortOrder) }).from(mediaItems);
  const [row] = await db
    .insert(mediaItems)
    .values({
      kind,
      url: blob.url,
      pathname: blob.pathname,
      contentType: blob.contentType,
      sizeBytes: blob.size,
      width: dim(input.width),
      height: dim(input.height),
      caption: cleanText(input.caption, MAX_CAPTION),
      altText: cleanText(input.altText, MAX_ALT),
      isPublished: input.publish,
      sortOrder: (last?.n ?? 0) + 10,
      createdById: actorId,
    })
    .onConflictDoNothing({ target: mediaItems.pathname })
    .returning();
  if (!row) throw new DomainError("That file is already in the gallery.", "CONFLICT", 409);
  await audit(actorId, "media.uploaded", "media", row.id, { kind, pathname: row.pathname, size: row.sizeBytes, published: row.isPublished });
  return row;
}

export async function updateMediaDetails(id: string, input: { caption: string | null; altText: string | null }, actorId: string) {
  const [row] = await db
    .update(mediaItems)
    .set({ caption: cleanText(input.caption, MAX_CAPTION), altText: cleanText(input.altText, MAX_ALT) })
    .where(eq(mediaItems.id, id))
    .returning();
  if (!row) throw new DomainError("That item no longer exists.", "NOT_FOUND", 404);
  await audit(actorId, "media.updated", "media", id, { caption: row.caption, altText: row.altText });
  return row;
}

export async function setMediaPublished(id: string, published: boolean, actorId: string) {
  const [row] = await db.update(mediaItems).set({ isPublished: published }).where(eq(mediaItems.id, id)).returning();
  if (!row) throw new DomainError("That item no longer exists.", "NOT_FOUND", 404);
  await audit(actorId, published ? "media.published" : "media.unpublished", "media", id, { pathname: row.pathname });
  return row;
}

/** Moves an item one place earlier or later in the gallery (swapping with its neighbour). */
export async function moveMedia(id: string, direction: "up" | "down", actorId: string) {
  await db.transaction(async (tx) => {
    // Lock the whole ordering so two moves can't interleave.
    const all = await tx.select({ id: mediaItems.id }).from(mediaItems).orderBy(asc(mediaItems.sortOrder), desc(mediaItems.createdAt)).for("update");
    const i = all.findIndex((r) => r.id === id);
    if (i < 0) throw new DomainError("That item no longer exists.", "NOT_FOUND", 404);
    const j = direction === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= all.length) return;
    [all[i], all[j]] = [all[j]!, all[i]!];
    // Renumber in steps of 10 so the order is explicit and stable.
    for (const [k, r] of all.entries()) await tx.update(mediaItems).set({ sortOrder: (k + 1) * 10 }).where(eq(mediaItems.id, r.id));
    await audit(actorId, "media.reordered", "media", id, { direction, position: j + 1 }, tx);
  });
}

/** Deletes the file from Blob storage and its record. */
export async function deleteMedia(id: string, actorId: string) {
  const [row] = await db.select().from(mediaItems).where(eq(mediaItems.id, id)).limit(1);
  if (!row) throw new DomainError("That item no longer exists.", "NOT_FOUND", 404);
  if (isMediaStorageConfigured()) {
    try {
      await del(row.url, { token: blobToken() });
    } catch (err) {
      console.error("[media] couldn't delete the file from storage", err);
      throw new DomainError("The file couldn't be removed from storage. Please try again.");
    }
  }
  await db.delete(mediaItems).where(and(eq(mediaItems.id, id)));
  await audit(actorId, "media.deleted", "media", id, { kind: row.kind as MediaKindValue, pathname: row.pathname });
  return row;
}

/** Counts for the admin header. */
export async function mediaCounts() {
  const [r] = await db
    .select({ total: sql<number>`count(*)::int`, published: sql<number>`count(*) filter (where ${mediaItems.isPublished})::int` })
    .from(mediaItems);
  return { total: r?.total ?? 0, published: r?.published ?? 0 };
}
