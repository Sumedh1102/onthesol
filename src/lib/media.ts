/**
 * Media gallery rules, shared by the admin upload form (instant feedback), the upload token route
 * and the server actions (authoritative). Pure: no database, no server-only.
 *
 * Only these types are accepted — raster photos and browser-playable videos. SVG, HTML, GIF and
 * anything else are refused (SVG and HTML can carry scripts).
 */

export const MEDIA_KINDS = ["IMAGE", "VIDEO"] as const;
export type MediaKindValue = (typeof MEDIA_KINDS)[number];

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"] as const;
export const VIDEO_TYPES = ["video/mp4", "video/webm"] as const;

/** 15 MB per photo, 200 MB per video. */
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
/** Files above this are uploaded in parts (more reliable on mobile connections). */
export const MULTIPART_THRESHOLD = 25 * 1024 * 1024;
/** At most this many files in one upload. */
export const MAX_FILES_PER_UPLOAD = 20;
export const MAX_CAPTION = 200;
export const MAX_ALT = 200;

/** Every gallery file lives under this folder of the Blob store. */
export const MEDIA_FOLDER = "gallery/";

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export const ACCEPT_ATTRIBUTE = [...IMAGE_TYPES, ...VIDEO_TYPES].join(",");

/** The gallery kind of a content type, or null when that type isn't allowed. */
export function mediaKindOf(contentType: string): MediaKindValue | null {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  if ((IMAGE_TYPES as readonly string[]).includes(type)) return "IMAGE";
  if ((VIDEO_TYPES as readonly string[]).includes(type)) return "VIDEO";
  return null;
}

export function maxBytesFor(kind: MediaKindValue): number {
  return kind === "VIDEO" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
}

/** "14.2 MB" / "820 KB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Why a file can't be uploaded, or null when it can. */
export function fileProblem(file: { name: string; type: string; size: number }): string | null {
  const kind = mediaKindOf(file.type);
  if (!kind) return `${file.name}: only JPG, PNG, WebP or AVIF photos and MP4 or WebM videos can be uploaded.`;
  if (file.size <= 0) return `${file.name} is empty.`;
  const max = maxBytesFor(kind);
  if (file.size > max) return `${file.name} is ${formatBytes(file.size)}; ${kind === "VIDEO" ? "videos" : "photos"} can be up to ${formatBytes(max)}.`;
  return null;
}

/**
 * The Blob pathname for an upload: gallery/<kind>/<safe name>.<ext>, the extension taken from the
 * content type (never from the user's file name). The store adds a random suffix.
 */
export function mediaPathname(fileName: string, contentType: string): string | null {
  const kind = mediaKindOf(contentType);
  if (!kind) return null;
  const base =
    fileName
      .replace(/\.[^.]*$/, "")
      .normalize("NFKD")
      .replace(/[^\w-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase()
      .slice(0, 60) || "media";
  return `${MEDIA_FOLDER}${kind === "VIDEO" ? "videos" : "photos"}/${base}.${EXTENSIONS[contentType.split(";")[0]!.trim().toLowerCase()]}`;
}

/** True for a pathname this app could have issued (gallery/photos/… or gallery/videos/…, no traversal). */
export function isGalleryPathname(pathname: string): boolean {
  return /^gallery\/(photos|videos)\/[\w-]+(-[A-Za-z0-9]+)?\.(jpg|png|webp|avif|mp4|webm)$/.test(pathname);
}

/** Collapses whitespace and trims; null for empty. */
export function cleanText(value: string | null | undefined, max: number): string | null {
  const v = (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return v || null;
}

/** Text a screen reader announces for a gallery photo. */
export function mediaAlt(item: { altText: string | null; caption: string | null; kind: MediaKindValue }, siteName: string): string {
  return item.altText ?? item.caption ?? (item.kind === "VIDEO" ? `Video at ${siteName}` : `Photo at ${siteName}`);
}
