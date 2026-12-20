import { ArrowRight, Info } from "lucide-react";
import Image from "next/image";
import facilityHall from "@/assets/images/facility-hall.webp";
import { BookLink } from "@/components/booking/selection-context";
import { ComingSoonBadge } from "@/components/booking/coming-soon-badge";
import { SportIcon } from "@/components/booking/sport-icon";
import { sportContent } from "@/content/sports";
import { formatMoney } from "@/lib/format";
import { cn, pluralize } from "@/lib/utils";
import type { PublicCourt, PublicSport } from "@/server/queries/public";
import { SectionHeading } from "./section-heading";

/**
 * Every sport the academy offers, from the database: one card each with its picture, a line
 * about it and the lowest hourly price, linking to the sport's own booking page. A sport with no
 * open court yet (e.g. a sport whose courts are all coming soon) shows a "Coming soon" badge and no count or price. Sports
 * without written copy (added later in the database) use their database description and the
 * facility photo.
 */
export function SportsOverview({ sports, courts }: { sports: PublicSport[]; courts: PublicCourt[] }) {
  return (
    <section id="sports" aria-labelledby="sports-title" className="scroll-mt-16 bg-paper py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          id="sports-title"
          eyebrow="Our sports"
          title="Multiple Sports. One Destination."
          intro="Choose your game, book your court and play at your convenience — by the hour or with a monthly rental."
        />

        <ul className={cn("mt-14 grid gap-6", sports.length === 2 ? "sm:grid-cols-2" : sports.length === 3 ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-4")}>
          {sports.map((sport) => {
            const content = sportContent(sport.slug);
            const list = courts.filter((c) => c.sport.slug === sport.slug && c.status === "ACTIVE");
            const from = list.length ? Math.min(...list.map((c) => c.price1h)) : null;
            const summary = content?.headline ?? sport.tagline ?? sport.description ?? `${sport.name} courts for casual play and training.`;
            return (
              <li key={sport.slug} id={`sport-${sport.slug}`} className="scroll-mt-24">
                <BookLink
                  sport={sport.slug}
                  aria-label={sport.comingSoon ? `${sport.name} — coming soon` : `Book ${sport.name}${from ? ` — from ${formatMoney(from)} an hour` : ""}`}
                  className="card card-hover group flex h-full flex-col overflow-hidden"
                >
                  <div className="relative aspect-[16/10] overflow-hidden bg-ink">
                    <Image
                      src={content?.image ?? facilityHall}
                      alt={content?.imageAlt ?? `${sport.name} at the academy (illustration)`}
                      fill
                      sizes="(min-width: 1280px) 23vw, (min-width: 1024px) 31vw, (min-width: 640px) 46vw, 100vw"
                      placeholder="blur"
                      style={{ objectPosition: content?.focus ?? "50% 50%" }}
                      className="object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]"
                    />
                    {sport.comingSoon ? (
                      <ComingSoonBadge className="absolute top-3 left-3" />
                    ) : (
                      <span className="absolute top-3 left-3 rounded-full bg-white/95 px-3 py-1 text-xs font-bold text-ink shadow-sm">
                        {pluralize(sport.bookableCount, content?.unit ?? "court")}
                        {sport.comingSoonCount ? <span className="font-semibold text-neon-ink"> · {sport.comingSoonCount} coming soon</span> : null}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-1 items-start gap-4 p-5 sm:p-6">
                    <SportIcon sport={sport.slug} className="mt-0.5 size-9 shrink-0 text-neon" />
                    <div className="min-w-0 flex-1">
                      <h3 className="display text-[1.55rem]">{sport.name}</h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted">{summary}</p>
                      {content?.notice ? (
                        <p className="mt-3 flex items-start gap-2 text-xs font-semibold text-ink">
                          <Info aria-hidden className="mt-px size-3.5 shrink-0 text-neon-ink" />
                          {content.notice}
                        </p>
                      ) : null}
                      {sport.comingSoon ? (
                        <p className="mt-4 text-sm font-semibold text-neon-ink">Booking opens soon</p>
                      ) : from ? (
                        <p className="mt-4 text-sm text-muted">
                          From <span className="tabular text-lg font-extrabold text-ink">{formatMoney(from)}</span> / hour
                        </p>
                      ) : null}
                    </div>
                    <span aria-hidden className="grid size-10 shrink-0 place-items-center self-center rounded-full border-2 border-neon text-neon-ink transition-colors group-hover:bg-neon group-hover:text-ink">
                      <ArrowRight className="size-4" />
                    </span>
                  </div>
                </BookLink>
              </li>
            );
          })}
        </ul>
        <p className="mt-5 text-center text-xs text-subtle">Court images are illustrative 3D renders.</p>
      </div>
    </section>
  );
}
