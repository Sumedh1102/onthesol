import { beforeEach, describe, expect, it, vi } from "vitest";
import { put } from "@vercel/blob";
import { db } from "@/server/db";
import { mediaItems, users } from "@/server/db/schema";
import { hashPassword } from "@/server/auth/password";
import { createSession } from "@/server/auth/session";
import { listMedia, publishedMedia } from "@/server/services/media";

/** Media Gallery: upload tokens, registration checks against the (fake) Blob store, admin-only actions. */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (arg: string | { name: string }) => void jar.delete(typeof arg === "string" ? arg : arg.name),
  }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.20", "user-agent": "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const actions = await import("@/server/actions/media");
const { POST: uploadToken } = await import("@/app/admin/media/upload/route");

const FAKE = process.env.FAKE_BLOB_URL!;
const form = (o: Record<string, string>) => Object.entries(o).reduce((fd, [k, v]) => (fd.set(k, v), fd), new FormData());
const WEBP = Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBPVP8 fake image bytes");
let n = 0;

async function makeUser(role: "ADMIN" | "SUPERVISOR") {
  const [u] = await db.insert(users).values({ name: `Media ${role} ${++n}`, email: `media-${role.toLowerCase()}-${n}-${Date.now()}@staff.test`, passwordHash: await hashPassword("correct-horse-battery"), role }).returning();
  return u!;
}
async function signInAs(user: { id: string; role: string }) {
  jar.clear();
  await createSession(user as Parameters<typeof createSession>[0]);
}
/** A file in the store, as a browser upload would leave it. */
const stored = (pathname: string, contentType = "image/webp", body: Buffer = WEBP) => put(pathname, body, { access: "public", contentType, addRandomSuffix: true, token: process.env.BLOB_READ_WRITE_TOKEN });
const blobs = async () => ((await (await fetch(`${FAKE}/__test/state`)).json()) as { blobs: { pathname: string }[] }).blobs.map((b) => b.pathname);
const tokenRequest = (pathname: string, contentType: string, origin = "http://localhost:3000") =>
  uploadToken(
    new Request("http://localhost:3000/admin/media/upload", {
      method: "POST",
      headers: { "content-type": "application/json", origin, host: "localhost:3000" },
      body: JSON.stringify({ type: "blob.generate-client-token", payload: { pathname, clientPayload: JSON.stringify({ contentType }), multipart: false } }),
    }),
  );

beforeEach(async () => {
  await db.delete(mediaItems);
  await fetch(`${FAKE}/__test/reset`);
  jar.clear();
});

describe("media gallery", () => {
  it("issues upload tokens only to administrators, only for gallery photos and videos", async () => {
    await signInAs(await makeUser("ADMIN"));
    const ok = await tokenRequest("gallery/photos/court.webp", "image/webp");
    expect(ok.status).toBe(200);
    const { clientToken } = (await ok.json()) as { clientToken: string };
    expect(clientToken).toMatch(/^vercel_blob_client_intstore_/);
    // The token carries the limits: photo types, 15 MB, random suffix, no overwrite.
    const payload = JSON.parse(Buffer.from(Buffer.from(clientToken.split("_")[4]!, "base64").toString().split(".")[1]!, "base64").toString());
    expect(payload).toMatchObject({ pathname: "gallery/photos/court.webp", allowedContentTypes: ["image/jpeg", "image/png", "image/webp", "image/avif"], maximumSizeInBytes: 15 * 1024 * 1024, addRandomSuffix: true, allowOverwrite: false });
    expect((await tokenRequest("gallery/videos/clip.mp4", "video/mp4")).status).toBe(200);

    for (const [pathname, type] of [
      ["gallery/photos/x.svg", "image/svg+xml"],
      ["gallery/photos/page.html", "text/html"],
      ["secrets/court.webp", "image/webp"],
      ["gallery/videos/court.webp", "image/webp"], // path doesn't match the declared kind
      ["gallery/photos/../../x.webp", "image/webp"],
    ]) {
      expect((await tokenRequest(pathname!, type!)).status, `${pathname} ${type}`).toBe(400);
    }
    expect((await tokenRequest("gallery/photos/court.webp", "image/webp", "https://evil.example")).status).toBe(403);

    await signInAs(await makeUser("SUPERVISOR"));
    expect((await tokenRequest("gallery/photos/court.webp", "image/webp")).status).toBe(403);
    jar.clear(); // signed out
    expect([401, 403]).toContain((await tokenRequest("gallery/photos/court.webp", "image/webp")).status);
  });

  it("registers only verified gallery files, then publishes, reorders and deletes them", async () => {
    const admin = await makeUser("ADMIN");
    await signInAs(admin);
    const a = await stored("gallery/photos/hall.webp");
    const b = await stored("gallery/photos/court.webp");

    const first = await actions.registerMediaAction({ url: a.url, width: 1600, height: 900, caption: "  The hall  ", altText: "Hall at night", publish: true });
    expect(first.ok).toBe(true);
    expect((await actions.registerMediaAction({ url: b.url, width: null, height: null, caption: null, altText: null, publish: false })).ok).toBe(true);
    // The same file twice: refused.
    expect(await actions.registerMediaAction({ url: a.url, width: null, height: null, caption: null, altText: null, publish: true })).toMatchObject({ ok: false, error: /already in the gallery/ });

    let items = await listMedia();
    expect(items.map((i) => [i.caption, i.isPublished, i.kind, i.width])).toEqual([
      ["The hall", true, "IMAGE", 1600],
      [null, false, "IMAGE", null],
    ]);
    expect((await publishedMedia()).map((i) => i.caption)).toEqual(["The hall"]);

    // Files that didn't come through the gallery upload, or aren't photos/videos.
    const outside = await stored("elsewhere/court.webp");
    expect(await actions.registerMediaAction({ url: outside.url, width: null, height: null, caption: null, altText: null, publish: true })).toMatchObject({ ok: false, error: /media gallery/ });
    const html = await stored("gallery/photos/trick.webp", "text/html", Buffer.from("<script>alert(1)</script>"));
    expect(await actions.registerMediaAction({ url: html.url, width: null, height: null, caption: null, altText: null, publish: true })).toMatchObject({ ok: false, error: /Only JPG, PNG, WebP or AVIF/ });
    expect(await blobs()).not.toContain(html.pathname); // removed from storage
    expect(await actions.registerMediaAction({ url: `${FAKE}/files/gallery/photos/missing.webp`, width: null, height: null, caption: null, altText: null, publish: true })).toMatchObject({ ok: false, error: /couldn't be found/ });
    expect(await listMedia()).toHaveLength(2);

    // Publish the second, move it first, edit, unpublish the first.
    const [one, two] = items as [(typeof items)[number], (typeof items)[number]];
    expect((await actions.setMediaPublishedAction(null, form({ mediaId: two.id, published: "yes" }))).ok).toBe(true);
    expect((await actions.moveMediaAction(null, form({ mediaId: two.id, direction: "up" }))).ok).toBe(true);
    expect((await actions.updateMediaAction(null, form({ mediaId: two.id, caption: "Centre court", altText: "Badminton court" }))).ok).toBe(true);
    expect((await actions.setMediaPublishedAction(null, form({ mediaId: one.id, published: "no" }))).ok).toBe(true);
    expect((await publishedMedia()).map((i) => [i.caption, i.altText])).toEqual([["Centre court", "Badminton court"]]);
    items = await listMedia();
    expect(items.map((i) => i.id)).toEqual([two.id, one.id]);

    // Delete removes the row and the stored file.
    expect((await actions.deleteMediaAction(null, form({ mediaId: one.id }))).ok).toBe(true);
    expect((await listMedia()).map((i) => i.id)).toEqual([two.id]);
    expect(await blobs()).not.toContain(one.pathname);
    expect(await blobs()).toContain(two.pathname);
  });

  it("uses the read-write token even when Vercel also provides OIDC and another store's BLOB_STORE_ID", async () => {
    // On Vercel, BLOB_STORE_ID can name a different (private) store; without an explicit token the
    // SDK would prefer OIDC with that store.
    process.env.BLOB_STORE_ID = "store_someotherprivatestore";
    process.env.VERCEL_OIDC_TOKEN = "header.eyJleHAiOjk5OTk5OTk5OTl9.signature";
    try {
      await signInAs(await makeUser("ADMIN"));
      expect((await tokenRequest("gallery/photos/court.webp", "image/webp")).status).toBe(200);
      const a = await stored("gallery/photos/hall.webp");
      const saved = await actions.registerMediaAction({ url: a.url, width: null, height: null, caption: null, altText: null, publish: true });
      expect(saved.ok).toBe(true);
      expect((await actions.deleteMediaAction(null, form({ mediaId: (saved as { data: { id: string } }).data.id }))).ok).toBe(true);
      expect(await blobs()).not.toContain(a.pathname);
    } finally {
      delete process.env.BLOB_STORE_ID;
      delete process.env.VERCEL_OIDC_TOKEN;
    }
  });

  it("refuses every media action to a supervisor", async () => {
    await signInAs(await makeUser("ADMIN"));
    const a = await stored("gallery/photos/hall.webp");
    const saved = await actions.registerMediaAction({ url: a.url, width: null, height: null, caption: null, altText: null, publish: true });
    const id = (saved as { data: { id: string } }).data.id;

    await signInAs(await makeUser("SUPERVISOR"));
    const b = await stored("gallery/photos/court.webp");
    const denied = { ok: false, error: /administrator/ };
    expect(await actions.registerMediaAction({ url: b.url, width: null, height: null, caption: null, altText: null, publish: true })).toMatchObject(denied);
    expect(await actions.setMediaPublishedAction(null, form({ mediaId: id, published: "no" }))).toMatchObject(denied);
    expect(await actions.moveMediaAction(null, form({ mediaId: id, direction: "down" }))).toMatchObject(denied);
    expect(await actions.updateMediaAction(null, form({ mediaId: id, caption: "x", altText: "" }))).toMatchObject(denied);
    expect(await actions.deleteMediaAction(null, form({ mediaId: id }))).toMatchObject(denied);
    expect(await listMedia()).toHaveLength(1);
    expect((await publishedMedia()).length).toBe(1);
  });
});
