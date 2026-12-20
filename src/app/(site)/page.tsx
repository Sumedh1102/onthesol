import type { Metadata } from "next";
import { BookingWizard } from "@/components/booking/booking-wizard";
import { AboutSection, CoachingStrip } from "@/components/home/about-section";
import { ContactSection } from "@/components/home/contact-section";
import { GallerySection } from "@/components/home/gallery-section";
import { CourtListing } from "@/components/home/court-listing";
import { RentalPricing } from "@/components/home/rental-pricing";
import { SectionHeading } from "@/components/home/section-heading";
import { SportsHero } from "@/components/home/sports-hero";
import { PlayCta } from "@/components/home/play-cta";
import { SportsOverview } from "@/components/home/sports-overview";
import { isPlaceholder, site } from "@/content/site";
import { parsePlan } from "@/lib/booking/plan";
import { courtDisplayName, tariffRows } from "@/lib/pricing";
import { getHomeData } from "@/server/queries/public";
import { publishedMedia } from "@/server/services/media";

// Live availability on every request.
export const dynamic = "force-dynamic";

// Only the canonical URL here: an `openGraph` key would replace (not extend) the root layout's
// Open Graph metadata, including the share image.
export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

/** schema.org description of the academy with its hourly court-rental offers (from the live rate card). */
function structuredData(data: Awaited<ReturnType<typeof getHomeData>>) {
  const rupees = (paise: number) => (paise / 100).toFixed(2);
  const offers = tariffRows(data.courts).flatMap((row) => {
    const what = row.courtLabel || row.surface ? `${row.sportName} ${[row.courtLabel, row.surface].filter(Boolean).join(" – ")}` : row.sportName;
    return [
      { "@type": "Offer", name: `${what} court rental — 1 hour`, price: rupees(row.price1h), priceCurrency: "INR", category: "Hourly court rental" },
      { "@type": "Offer", name: `${what} court rental — 2 hours`, price: rupees(row.price1h * 2), priceCurrency: "INR", category: "Hourly court rental" },
    ];
  });
  const address = site.contact.addressLines.filter((l) => !isPlaceholder(l));
  return {
    "@context": "https://schema.org",
    "@type": "SportsActivityLocation",
    name: site.name,
    slogan: site.motto,
    description: site.description,
    url: site.url,
    image: `${site.url}/opengraph-image.jpg`,
    sport: data.sports.filter((s) => !s.comingSoon).map((s) => s.name),
    ...(isPlaceholder(site.contact.phone) ? {} : { telephone: site.contact.phones.map((p) => p.replace(/\s/g, "")) }),
    openingHoursSpecification: site.openingHours.map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: h.days, opens: h.opens, closes: h.closes })),
    ...(isPlaceholder(site.contact.email) ? {} : { email: site.contact.email }),
    geo: { "@type": "GeoCoordinates", latitude: site.location.latitude, longitude: site.location.longitude },
    hasMap: site.location.placeUrl,
    ...(address.length ? { address: { "@type": "PostalAddress", streetAddress: address.join(", "), addressCountry: "IN" } } : {}),
    amenityFeature: data.courts.filter((c) => c.status !== "COMING_SOON").map((c) => ({ "@type": "LocationFeatureSpecification", name: courtDisplayName(c), value: true })),
    makesOffer: offers,
  };
}

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const { court, sport, type, plan } = await searchParams;
  const [data, gallery] = await Promise.all([getHomeData(), publishedMedia()]);
  const initialCourt = typeof court === "string" ? court : null;
  const initialSport = typeof sport === "string" && data.sports.some((s) => s.slug === sport) ? sport : null;
  const initialPlan = parsePlan(plan, type);
  const jsonLd = JSON.stringify(structuredData(data)).replace(/</g, "\\u003c");

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <SportsHero sports={data.sports} hours={data.hours} />
      <SportsOverview sports={data.sports} courts={data.courts} />

      <section id="courts" aria-labelledby="courts-title" className="scroll-mt-16 bg-white py-20 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            id="courts-title"
            eyebrow="Our courts"
            title="Pick Your Court"
            intro="Availability below is live — straight from the booking system. Choose a court to start booking."
          />
          <div className="mt-10">
            <CourtListing courts={data.courts} today={data.window.today} />
          </div>
          <p className="mt-6 text-center text-xs text-subtle">Court images are illustrative 3D renders.</p>
        </div>
      </section>

      <RentalPricing courts={data.courts} />
      <AboutSection />
      <CoachingStrip />
      <GallerySection items={gallery} limit={9} showAllLink />
      <PlayCta />

      <section id="book" aria-labelledby="book-title" className="scroll-mt-16 bg-paper py-20 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            id="book-title"
            eyebrow="Book a court"
            title="Find Your Slot"
            intro="Choose a sport, court, date, duration and time — by the hour, or the same slot every Monday to Saturday for 1, 3, 6 or 12 months. You'll pay securely with Razorpay, and your court is confirmed the moment the payment is verified."
            className="mb-12"
          />
          <BookingWizard
            courts={data.courts}
            sports={data.sports}
            today={data.window.today}
            lastDate={data.window.lastDate}
            holdMinutes={data.holdMinutes}
            hours={data.hours}
            paymentsEnabled={data.paymentsEnabled}
            initialCourtSlug={initialCourt}
            initialSportSlug={initialSport}
            initialPlan={initialPlan}
          />
        </div>
      </section>

      <ContactSection hours={data.hours} />
    </>
  );
}
