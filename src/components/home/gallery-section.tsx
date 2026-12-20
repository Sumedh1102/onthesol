import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { GalleryGrid, type GalleryItem } from "./gallery";
import { SectionHeading } from "./section-heading";

/**
 * The website's Gallery: published photos and videos from /admin/media, in the administrator's
 * order. Renders nothing when nothing is published.
 */
export function GallerySection({ items, limit, showAllLink = false, headingLevel = "h2" }: { items: GalleryItem[]; limit?: number; showAllLink?: boolean; headingLevel?: "h1" | "h2" }) {
  if (!items.length) return null;
  const shown = limit ? items.slice(0, limit) : items;
  return (
    <section id="gallery" aria-labelledby="gallery-title" className="scroll-mt-16 bg-paper py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading id="gallery-title" eyebrow="Gallery" title="Life at On The Sol" intro="Moments from our courts — games, players and the place we play." as={headingLevel} />
        <div className="mt-10">
          <GalleryGrid items={shown} />
        </div>
        {showAllLink && items.length > shown.length ? (
          <div className="mt-8 text-center">
            <Link href="/gallery" className={buttonClass({ variant: "dark", size: "md" })}>
              View all {items.length} photos &amp; videos <ArrowRight aria-hidden className="size-4" />
            </Link>
          </div>
        ) : null}
      </div>
    </section>
  );
}
