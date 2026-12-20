import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { IMAGE_TYPES, isGalleryPathname, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, mediaKindOf, VIDEO_TYPES } from "@/lib/media";
import { assertPermission } from "@/server/auth/guards";
import { DomainError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, readJson } from "@/server/http";
import { blobToken, isMediaStorageConfigured } from "@/server/services/media";

/**
 * Issues short-lived client tokens for direct browser → Vercel Blob uploads from /admin/media
 * (files never pass through this function, so videos aren't limited by the request body size).
 *
 * It lives under /admin so the admin session cookie (path /admin) is sent; the proxy turns away
 * supervisors early, and every request is re-checked here against the database. Each token only
 * allows the declared kind's content types and size, under gallery/, with a random suffix. No
 * upload-completed callback is used: the browser registers the finished upload with a server
 * action, which verifies it in the store before saving it.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    await assertPermission("media.manage", "Only an administrator can upload media.");
    if (!isMediaStorageConfigured()) throw new DomainError("Media storage isn't connected yet. Set BLOB_READ_WRITE_TOKEN on the server.", "CONFLICT", 503);
    const body = (await readJson(request)) as HandleUploadBody;
    if (body?.type !== "blob.generate-client-token") throw new DomainError("Unsupported request.");

    const result = await handleUpload({
      token: blobToken(),
      body,
      request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const declared = (() => {
          try {
            return JSON.parse(clientPayload ?? "{}") as { contentType?: string };
          } catch {
            return {};
          }
        })();
        const kind = mediaKindOf(declared.contentType ?? "");
        // The pathname is built by the form from the content type; it must match the kind declared.
        if (!kind || !isGalleryPathname(pathname) || !pathname.startsWith(kind === "VIDEO" ? "gallery/videos/" : "gallery/photos/")) {
          throw new DomainError("Only JPG, PNG, WebP or AVIF photos and MP4 or WebM videos can be uploaded.");
        }
        return {
          allowedContentTypes: kind === "VIDEO" ? [...VIDEO_TYPES] : [...IMAGE_TYPES],
          maximumSizeInBytes: kind === "VIDEO" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES,
          addRandomSuffix: true,
          allowOverwrite: false,
          cacheControlMaxAge: 60 * 60 * 24 * 365,
          validUntil: Date.now() + 30 * 60_000,
        };
      },
    });
    return json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
