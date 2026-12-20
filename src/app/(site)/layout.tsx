import { connection } from "next/server";
import { BookingSelectionProvider } from "@/components/booking/selection-context";
import { NavigationBar } from "@/components/site/navigation-bar";
import { OfferTicker } from "@/components/site/offer-ticker";
import { PromoPoster } from "@/components/site/promo-poster";
import { SiteFooter } from "@/components/site/site-footer";
import { publishedMedia } from "@/server/services/media";
import { publicOffers } from "@/server/services/offers";

/** Height of the offer announcement bar when there is one (globals.css --ticker-h). */
const TICKER_HEIGHT = "2.25rem";

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  // Offers and the gallery change from /admin at any time: read them per request.
  await connection();
  const [offers, gallery] = await Promise.all([publicOffers(), publishedMedia(1)]);
  return (
    <BookingSelectionProvider>
      {offers.length ? <style>{`:root{--ticker-h:${TICKER_HEIGHT}}`}</style> : null}
      <NavigationBar ticker={<OfferTicker offers={offers} />} showGallery={gallery.length > 0} />
      <main id="main" className="pt-[var(--ticker-h)]">
        {children}
      </main>
      <SiteFooter />
      <PromoPoster />
    </BookingSelectionProvider>
  );
}
