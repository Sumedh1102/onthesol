import Link from "next/link";
import { MediaLibrary, MediaUploader } from "@/components/admin/media-manager";
import { PageHeader, Panel } from "@/components/admin/page-header";
import { requirePermission } from "@/server/auth/guards";
import { isMediaStorageConfigured, listMedia } from "@/server/services/media";

export const metadata = { title: "Media Gallery" };

/** ADMIN-only: upload, caption, order, publish and delete the website's photos and videos. */
export default async function AdminMediaPage() {
  await requirePermission("media.manage");
  const items = await listMedia();
  const published = items.filter((m) => m.isPublished).length;
  return (
    <>
      <PageHeader
        eyebrow="Website"
        title="Media Gallery"
        description={
          <>
            Photos and videos for the Gallery section of the website. Published items appear there automatically, in the order below.{" "}
            <Link href="/#gallery" target="_blank" className="font-semibold text-neon-ink hover:underline">
              View the gallery
            </Link>
          </>
        }
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {[
          ["On the website", published, "Published items"],
          ["Hidden", items.length - published, "Uploaded but not published"],
          ["Photos / videos", `${items.filter((m) => m.kind === "IMAGE").length} / ${items.filter((m) => m.kind === "VIDEO").length}`, "In the library"],
        ].map(([label, value, hint]) => (
          <div key={label as string} className="rounded-[var(--radius-card)] border border-line bg-white px-5 py-4">
            <p className="eyebrow text-subtle">{label}</p>
            <p className="display tabular mt-1 text-[2rem] leading-none">{value}</p>
            <p className="mt-1 text-xs text-muted">{hint}</p>
          </div>
        ))}
      </div>
      <Panel title="Upload">
        <MediaUploader enabled={isMediaStorageConfigured()} />
      </Panel>
      <Panel title={`Library (${items.length})`} className="mt-6">
        <MediaLibrary
          items={items.map((m) => ({
            id: m.id,
            kind: m.kind,
            url: m.url,
            contentType: m.contentType,
            sizeBytes: m.sizeBytes,
            width: m.width,
            height: m.height,
            caption: m.caption,
            altText: m.altText,
            isPublished: m.isPublished,
            createdAt: m.createdAt.toISOString(),
          }))}
        />
      </Panel>
    </>
  );
}
