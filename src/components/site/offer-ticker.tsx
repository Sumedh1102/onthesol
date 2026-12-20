"use client";

import { Pause, Play, Tag } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { formatDate } from "@/lib/format";
import { MIN_OFFER_SLOTS, offerValueLabel } from "@/lib/offers";
import { cn } from "@/lib/utils";
import type { PublicOffer } from "@/server/services/offers";

/** One offer as a line: "Launch Offer · 50% OFF from the 2nd hour · 2+ hours · All sports · till 31 Dec 2026". */
function OfferText({ offer }: { offer: PublicOffer }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <Tag aria-hidden className="size-3.5 shrink-0 text-neon" />
      <span className="font-bold text-white">{offer.name}</span>
      <span aria-hidden className="text-white/40">·</span>
      <span className="font-extrabold text-neon">{offerValueLabel(offer)}</span>
      <span className="text-white/85">
        from the 2nd hour on {MIN_OFFER_SLOTS}+ hour bookings · {offer.appliesTo} · till {formatDate(offer.validUntil, "medium")}
      </span>
    </span>
  );
}

/**
 * The announcement bar above the main navigation: every active, currently valid offer from
 * /admin/offers (the server decides which; an empty list renders nothing). Several offers scroll
 * sideways in a loop that pauses on hover, on keyboard focus and with the pause button; with
 * "reduce motion" they don't move (the row scrolls by hand instead).
 */
export function OfferTicker({ offers }: { offers: PublicOffer[] }) {
  const [paused, setPaused] = useState(false);
  if (!offers.length) return null;
  const moving = offers.length > 1;
  const reps = Math.ceil(6 / offers.length);
  const label = offers.length === 1 ? "Current offer" : `${offers.length} current offers`;
  return (
    <div role="region" aria-label={label} className="offer-ticker relative flex h-[var(--ticker-h)] items-center overflow-hidden bg-ink text-[0.8rem] sm:text-sm" data-testid="offer-ticker">
      <span className="relative z-10 hidden h-full shrink-0 items-center bg-sun px-3 text-xs font-extrabold tracking-wide text-white uppercase sm:flex">Offers</span>

      {moving ? (
        <div className={cn("ticker-viewport relative min-w-0 flex-1 overflow-hidden", paused && "is-paused")}>
          {/* Two identical copies side by side; the track moves by one copy's width and loops
              seamlessly. Each copy repeats the offers so it is wider than any screen. Only the
              first run is read by screen readers (and the only one shown with reduced motion). */}
          <div className="ticker-track flex w-max" style={{ ["--ticker-duration" as string]: `${Math.max(24, offers.length * reps * 9)}s` }}>
            {[0, 1].map((copy) => (
              <div key={copy} aria-hidden={copy === 1 || undefined} className="flex shrink-0">
                {Array.from({ length: reps }, (_, rep) => (
                  <ul key={rep} aria-hidden={(copy === 0 && rep > 0) || undefined} className="flex shrink-0 items-center gap-10 pr-10 pl-4">
                    {offers.map((o) => (
                      <li key={o.id}>
                        <OfferText offer={o} />
                      </li>
                    ))}
                  </ul>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="min-w-0 flex-1 overflow-x-auto px-4 [scrollbar-width:none]">
          <OfferText offer={offers[0]!} />
        </div>
      )}

      <div className="relative z-10 flex h-full shrink-0 items-center gap-1 bg-ink pr-2 pl-2 shadow-[-12px_0_12px_var(--color-ink)]">
        {moving ? (
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? "Play the offers" : "Pause the offers"}
            aria-pressed={paused}
            className="ticker-toggle grid size-7 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-white"
          >
            {paused ? <Play aria-hidden className="size-3.5" /> : <Pause aria-hidden className="size-3.5" />}
          </button>
        ) : null}
        <Link href="/#book" className="rounded-full bg-sun px-3 py-1 text-xs font-bold whitespace-nowrap text-white transition-colors hover:bg-sun-hover">
          Book now
        </Link>
      </div>
    </div>
  );
}
