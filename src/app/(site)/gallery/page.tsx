import type { Metadata } from "next";
import Link from "next/link";
import { GallerySection } from "@/components/home/gallery-section";
import { buttonClass } from "@/components/ui/button";
import { site } from "@/content/site";
import { publishedMedia } from "@/server/services/media";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Gallery",
  description: `Photos and videos from ${site.name}: badminton, pickleball, basketball and table tennis.`,
  alternates: { canonical: "/gallery" },
};

/** Every published photo and video (the home page shows the first few). */
export default async function GalleryPage() {
  const items = await publishedMedia(200);
  if (!items.length) {
    return (
      <section className="bg-paper px-4 pt-32 pb-24 text-center sm:pt-40">
        <p className="eyebrow text-neon-ink">Gallery</p>
        <h1 className="display mt-3 text-[clamp(2rem,4.6vw,3.25rem)]">Photos coming soon</h1>
        <p className="mx-auto mt-4 max-w-md text-muted">We&apos;re putting together photos and videos from our courts. In the meantime, book a court and come see it for yourself.</p>
        <Link href="/#book" className={buttonClass({ variant: "primary", size: "lg" }, "mt-8")}>
          Book a Court
        </Link>
      </section>
    );
  }
  return (
    <div className="pt-16 sm:pt-[4.5rem]">
      <GallerySection items={items} headingLevel="h1" />
    </div>
  );
}
