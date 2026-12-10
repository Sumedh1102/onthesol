import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BookingWizard, SportComingSoon } from "@/components/booking/booking-wizard";
import { ComingSoonBadge } from "@/components/booking/coming-soon-badge";
import { SportIcon } from "@/components/booking/sport-icon";
import { site } from "@/content/site";
import { sportContent } from "@/content/sports";
import { parsePlan } from "@/lib/booking/plan";
import { describeHours } from "@/lib/booking/rules";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getHomeData } from "@/server/queries/public";
import { sportBookingPath } from "@/lib/booking/links";

// Live availability on every request.
export const dynamic = "force-dynamic";

const slugOk = (slug: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 60;

export async function generateMetadata({ params }: PageProps<"/book/[sport]">): Promise<Metadata> {
  const { sport } = await params;
  if (!slugOk(sport)) return {};
  const data = await getHomeData();
  const info = data.sports.find((s) => s.slug === sport);
  if (!info) return {};
  return {
    title: `Book a ${info.name} Court Online`,
    description: info.comingSoon
      ? `${info.name} at ${site.name} is coming soon. Online booking opens once courts and prices are announced.`
      : `Book a ${info.name.toLowerCase()} court at ${site.name}: live availability, ${describeHours(data.hours)}, by the hour or for 1, 3, 6 or 12 months, with secure Razorpay payment.`,
    alternates: { canonical: sportBookingPath(info.slug) },
  };
}

/**
 * A sport's own booking page (/book/badminton, /book/pickleball, …): only what's needed to book
 * and pay — the sport, its courts, date, duration, the time list, details and Razorpay checkout.
 * It reuses the home page's booking wizard and the same APIs; the sport is fixed here.
 */
export default async function SportBookingPage({ params, searchParams }: PageProps<"/book/[sport]">) {
  const { sport } = await params;
  if (!slugOk(sport)) notFound();
  const { court, plan, type } = await searchParams;
  const data = await getHomeData();
  const info = data.sports.find((s) => s.slug === sport);
  if (!info) notFound();
  const content = sportContent(info.slug);
  const courts = data.courts.filter((c) => c.sport.slug === info.slug);
  const open = courts.filter((c) => c.status === "ACTIVE");
  const from = open.length ? Math.min(...open.map((c) => c.price1h)) : null;

  return (
    <div className="bg-paper pt-16 sm:pt-[4.5rem]">
      <section aria-labelledby="sport-title" className="border-b border-line bg-white">
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
          <nav aria-label="Breadcrumb">
            <ol className="flex flex-wrap items-center gap-1 text-xs font-medium text-muted">
              <li>
                <Link href="/" className="hover:text-ink hover:underline">
                  Home
                </Link>
              </li>
              <li aria-hidden>
                <ChevronRight className="size-3.5" />
              </li>
              <li>
                <Link href="/#book" className="hover:text-ink hover:underline">
                  Book a court
                </Link>
              </li>
              <li aria-hidden>
                <ChevronRight className="size-3.5" />
              </li>
              <li aria-current="page" className="text-ink">
                {info.name}
              </li>
            </ol>
          </nav>
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-ink text-neon">
              <SportIcon sport={info.slug} className="size-9" />
            </span>
            <div className="min-w-0">
              <h1 id="sport-title" className="display flex flex-wrap items-center gap-3 text-[clamp(1.9rem,5vw,2.75rem)] leading-none">
                Book {info.name}
                {info.comingSoon ? <ComingSoonBadge /> : null}
              </h1>
              <p className="mt-2 text-sm text-muted sm:text-base">
                {info.comingSoon
                  ? "Not bookable yet."
                  : `${open.length} ${open.length === 1 ? "court" : "courts"} bookable${info.comingSoonCount ? ` · ${info.comingSoonCount} coming soon` : ""} · ${describeHours(data.hours)} daily${from !== null ? ` · from ${formatMoney(from)}/hour` : ""}`}
              </p>
            </div>
          </div>
          {/* Other sports' booking pages. */}
          <nav aria-label="Other sports" className="no-scrollbar -mx-4 mt-6 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            {data.sports.map((s) => {
              const current = s.slug === info.slug;
              return (
                <Link
                  key={s.slug}
                  href={sportBookingPath(s.slug)}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
                    current ? "border-ink bg-ink text-white" : "border-line-strong bg-white text-ink hover:border-ink",
                  )}
                >
                  <SportIcon sport={s.slug} className="size-5" />
                  {s.name}
                  {s.comingSoon ? <span className="text-[0.7rem] font-medium opacity-70">· soon</span> : null}
                </Link>
              );
            })}
          </nav>
        </div>
      </section>

      <section id="book" aria-label={`Book ${info.name}`} className="scroll-mt-16 py-8 sm:py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {info.comingSoon ? (
            <div className="card p-5 sm:p-8">
              <SportComingSoon name={info.name} />
              <p className="mt-6 text-sm text-muted">
                {content?.summary ?? info.description}{" "}
                <Link href="/#contact" className="font-semibold text-neon-ink underline underline-offset-4">
                  Contact us
                </Link>{" "}
                to register your interest.
              </p>
            </div>
          ) : (
            <BookingWizard
              courts={data.courts}
              sports={data.sports}
              today={data.window.today}
              lastDate={data.window.lastDate}
              holdMinutes={data.holdMinutes}
              hours={data.hours}
              paymentsEnabled={data.paymentsEnabled}
              initialCourtSlug={typeof court === "string" ? court : null}
              initialSportSlug={info.slug}
              initialPlan={parsePlan(plan, type)}
              fixedSport={info.slug}
            />
          )}
        </div>
      </section>
    </div>
  );
}
