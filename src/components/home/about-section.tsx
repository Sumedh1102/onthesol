import { ArrowRight, CalendarRange, LayoutGrid, Layers, ShieldCheck } from "lucide-react";
import Image from "next/image";
import facilityHall from "@/assets/images/facility-hall.webp";
import { Wordmark } from "@/components/brand/wordmark";
import { buttonClass } from "@/components/ui/button";
import { site, whatsappHref } from "@/content/site";

/** Pre-filled WhatsApp message for the coaching enquiry. */
const COACHING_MESSAGE = `Hi ${site.name}, I'm interested in coaching. Please share the details of the batches, timings and fees.`;

/** Only what the rate card states or the booking system does — no invented amenities. */
const HIGHLIGHTS = [
  { icon: LayoutGrid, title: "Multiple sports", body: "Badminton, pickleball, basketball and table tennis — bring the whole group to one academy." },
  { icon: Layers, title: "Two badminton surfaces", body: "A 5 mm green mat on Court 1 or a 2.5 mm wooden finish on Court 2." },
  { icon: CalendarRange, title: "Hourly or monthly", body: "Book as many hours as you need, or rent your slot Monday to Saturday for 1, 3, 6 or 12 months." },
  { icon: ShieldCheck, title: "Live, secure booking", body: "See free slots in real time and pay with Razorpay; confirmed once verified." },
];

/**
 * About the academy and its coaching — as stated on the rate card: "All our coaches are state
 * certified and highly experienced in training players for states and nationals." No coach
 * names, certificates or results are shown; none have been provided.
 */
export function AboutSection() {
  const coachingHref = whatsappHref(site.contact.whatsapp, COACHING_MESSAGE);
  return (
    <section id="about" aria-labelledby="about-title" className="relative scroll-mt-16 overflow-hidden bg-white">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        {/* The hall, cut on a diagonal into the copy on wide screens. */}
        <div className="relative isolate min-h-72 overflow-hidden bg-ink sm:min-h-96 lg:min-h-full lg:[clip-path:polygon(0_0,100%_0,88%_100%,0_100%)]">
          <Image src={facilityHall} alt="The academy's indoor hall with courts under arena lights (illustration)" fill sizes="(min-width: 1024px) 50vw, 100vw" quality={70} placeholder="blur" className="-z-10 object-cover" />
          <div aria-hidden className="absolute inset-0 -z-10 bg-[linear-gradient(135deg,rgb(8_40_30/0.75)_0%,rgb(8_40_30/0.25)_60%,rgb(8_40_30/0.55)_100%)]" />
          <div className="absolute bottom-6 left-6 sm:bottom-10 sm:left-10">
            <Wordmark size="xl" imageClassName="h-20 sm:h-28" />
            <p className="mt-3 text-sm font-semibold text-white/85">Sol to Success</p>
          </div>
        </div>

        <div className="relative px-4 py-16 sm:px-10 sm:py-20 lg:py-24 lg:pr-20 lg:pl-12">
          {/* Orange accent on the right edge, as in the academy's signage. */}
          <span aria-hidden className="absolute inset-y-0 right-0 hidden w-10 bg-neon [clip-path:polygon(70%_0,100%_0,100%_100%,0_100%)] lg:block" />
          <p className="eyebrow text-neon-ink">About us</p>
          <h2 id="about-title" className="display mt-3 text-[clamp(2rem,4.6vw,3.25rem)]">
            Get to know
            <br />
            On The Sol
          </h2>
          <span aria-hidden className="accent-rule mt-5" />
          <p className="mt-6 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
            {site.name} is a multi-sport academy built for players of every level. Rent a court by the hour for a game with friends, reserve a regular slot every month, or
            train with our coaches.
          </p>

          <ul className="mt-9 grid gap-3 sm:grid-cols-2">
            {HIGHLIGHTS.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-3.5 rounded-xl border border-line bg-paper p-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-sun-soft text-neon-ink">
                  <Icon aria-hidden className="size-5" strokeWidth={1.8} />
                </span>
                <span>
                  <h3 className="text-[0.95rem] font-bold">{title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{body}</p>
                </span>
              </li>
            ))}
          </ul>

          <div id="coaching" className="mt-6 flex scroll-mt-24 flex-col gap-4 rounded-[var(--radius-card)] bg-ink px-5 py-5 text-white sm:px-6 md:flex-row md:items-center md:gap-6">
            <div className="flex-1">
              <h3 className="eyebrow text-neon">Coaching</h3>
              <p className="mt-2 leading-relaxed text-white/85">All our coaches are state certified and highly experienced in training players for state and national competitions.</p>
            </div>
            {coachingHref ? (
              <a href={coachingHref} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: "light", size: "md" }, "shrink-0 self-start md:self-auto")}>
                Enquire on WhatsApp <ArrowRight aria-hidden className="size-4" />
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
