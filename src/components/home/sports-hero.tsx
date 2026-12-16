import { ArrowRight, CalendarCheck, CalendarRange, Radio, Trophy } from "lucide-react";
import { getImageProps } from "next/image";
import Link from "next/link";
import heroCourt from "@/assets/images/hero-court.webp";
import heroCourtPortrait from "@/assets/images/hero-court-portrait.webp";
import { buttonClass } from "@/components/ui/button";
import { site } from "@/content/site";
import { describeHours, type BookingHours } from "@/lib/booking/rules";

/** Art-directed backdrop: the wide hall on desktop, a portrait crop on phones. */
function Backdrop() {
  const common = { alt: "", sizes: "100vw", quality: 75 } as const;
  const { props: wide } = getImageProps({ ...common, src: heroCourt });
  const { props: tall } = getImageProps({ ...common, src: heroCourtPortrait });
  return (
    <picture>
      <source media="(min-width: 768px)" srcSet={wide.srcSet} sizes="100vw" />
      <img {...tall} alt="" fetchPriority="high" className="absolute inset-0 size-full object-cover object-[60%_center] md:object-center" />
    </picture>
  );
}

/** "Badminton, Pickleball and Basketball" from whatever sports are open. */
function listSports(names: string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * First impression: the academy's tagline over the hall, the two main actions, and a strip of
 * what the booking system really offers (no invented amenities).
 */
export function SportsHero({ sports, hours }: { sports: { slug: string; name: string }[]; hours: BookingHours }) {
  const features = [
    { icon: CalendarCheck, title: "Online booking", body: "Book and pay in a few taps" },
    { icon: Radio, title: "Live availability", body: `Real-time slots · ${describeHours(hours)}` },
    { icon: Trophy, title: "Multiple sports", body: sports.map((s) => s.name).join(" · ") || "Courts for every game" },
    { icon: CalendarRange, title: "Hourly or monthly", body: "Any number of hours, or 1, 3, 6 & 12-month rentals" },
  ];
  return (
    <section id="top" aria-labelledby="hero-title">
      <div className="relative isolate overflow-hidden bg-ink text-white">
        <div aria-hidden className="absolute inset-0 -z-10">
          <Backdrop />
          {/* Legibility: deep green behind the type, the court showing through on the right. */}
          <div className="absolute inset-0 bg-[linear-gradient(90deg,rgb(8_40_30/0.96)_0%,rgb(8_40_30/0.86)_36%,rgb(8_40_30/0.35)_72%,rgb(8_40_30/0.5)_100%)] max-md:bg-[linear-gradient(180deg,rgb(8_40_30/0.7)_0%,rgb(8_40_30/0.55)_35%,rgb(8_40_30/0.95)_75%)]" />
        </div>

        <div className="mx-auto flex min-h-[min(44rem,92svh)] w-full max-w-7xl flex-col justify-center px-4 pt-28 pb-16 sm:px-6 sm:pt-32 sm:pb-20 lg:px-8">
          <p className="eyebrow flex items-center gap-3 text-white/85">
            Play <span aria-hidden className="size-1 rounded-full bg-neon" /> Train <span aria-hidden className="size-1 rounded-full bg-neon" /> Compete
          </p>
          <h1 id="hero-title" className="display-hero mt-5 text-[clamp(3.2rem,10.5vw,7.5rem)]">
            <span className="block">Sol to</span>
            <span className="block text-neon">Success</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-white/85 sm:text-xl">
            {site.name} — your all-in-one destination for {listSports(sports.map((s) => s.name)) || "court sports"}.
          </p>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/65 sm:text-base">Check live availability, book by the hour or the month, and pay securely online.</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link href="/#book" className={buttonClass({ variant: "primary", size: "lg" })}>
              Book a Court <ArrowRight aria-hidden className="size-4" />
            </Link>
            <Link href="/#courts" className={buttonClass({ variant: "ghostLight", size: "lg" })}>
              View Courts
            </Link>
          </div>
        </div>
      </div>

      {/* What the academy offers, straight under the hero. */}
      <div className="border-b border-line bg-white">
        <ul className="mx-auto grid max-w-7xl grid-cols-2 gap-x-4 gap-y-6 px-4 py-7 sm:px-6 lg:grid-cols-4 lg:px-8">
          {features.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex items-start gap-3.5">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-paper text-ink">
                <Icon aria-hidden className="size-5" strokeWidth={1.8} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink sm:text-[0.95rem]">{title}</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted sm:text-[0.8rem]">{body}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
