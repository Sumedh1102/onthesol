import { ArrowRight, Eye, Quote } from "lucide-react";
import Image from "next/image";
import facilityHall from "@/assets/images/facility-hall.webp";
import founderPhoto from "@/assets/images/founder-darshan-baphna.webp";
import { Wordmark } from "@/components/brand/wordmark";
import { buttonClass } from "@/components/ui/button";
import { site, whatsappHref } from "@/content/site";

/**
 * About On The Sol: the academy's own text, word for word (do not shorten or rewrite it), in
 * three parts — About On The Sol, The Vision and Meet the Founder. The founder card shows the
 * photograph the academy provided (src/assets/images/founder-darshan-baphna.webp: a head-and-
 * shoulders crop of the original, otherwise unedited; don't replace it with stock imagery).
 */
const ABOUT = {
  eyebrow: "ABOUT ON THE SOL",
  title: "More Than Just a Place to Play.",
  paragraphs: [
    "At On The Sol, we believe sports are for everyone. Whether you're a regular player, someone trying a sport for the first time, or simply looking for a fun way to spend time with friends, there's a place for you here.",
    "On The Sol is a multi-sport facility created to bring people together through the joy of playing. With spaces for badminton, pickleball, basketball and table tennis, we make it easier for you to pick your sport, book your slot and get playing.",
  ],
  closing: "Because sometimes, all you need is a court, a few good people and a reason to play.",
};

const VISION = {
  eyebrow: "THE VISION",
  text: "To make sports a more accessible and enjoyable part of everyday life by creating spaces where people can come together, discover different sports and experience the joy of playing.",
};

const FOUNDER = {
  eyebrow: "MEET THE FOUNDER",
  name: "Darshan Baphna",
  role: "Founder, On The Sol",
  paragraphs: [
    "Sports have been a part of Darshan's life for as long as he can remember. Sports has shaped many of his experiences and deepened his love for sports.",
    "Having grown up with a passion for playing, he always understood the importance of having accessible spaces where people could come together and enjoy sports.",
    "Over the years, that thought grew into a vision of creating a space that brings different sports and people together.",
    "And that's how On The Sol came to life — a passion that began on the court, now creating a space for everyone to experience the joy of playing.",
  ],
};

export function AboutSection() {
  return (
    <section id="about" aria-labelledby="about-title" className="relative scroll-mt-16 overflow-hidden bg-white">
      {/* 1 · About On The Sol */}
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
          <p className="eyebrow text-neon-ink">{ABOUT.eyebrow}</p>
          <h2 id="about-title" className="display mt-3 max-w-xl text-[clamp(2rem,4.6vw,3.25rem)] leading-[1.05]">
            {ABOUT.title}
          </h2>
          <span aria-hidden className="accent-rule mt-5" />
          <div className="mt-6 max-w-xl space-y-4 text-base leading-relaxed text-muted sm:text-lg">
            {ABOUT.paragraphs.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
          <p className="mt-7 max-w-xl border-l-4 border-neon pl-4 text-lg leading-snug font-bold text-ink sm:text-xl">{ABOUT.closing}</p>
        </div>
      </div>

      {/* 2 · The Vision */}
      <div className="surface-dark relative isolate overflow-hidden bg-ink text-white">
        <span aria-hidden className="absolute -top-24 -right-24 -z-10 size-72 rounded-full border-[28px] border-white/5" />
        <div className="mx-auto max-w-5xl px-4 py-16 text-center sm:px-6 sm:py-20 lg:px-8">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-neon text-ink">
            <Eye aria-hidden className="size-6" strokeWidth={2} />
          </span>
          <h3 className="eyebrow mt-5 text-neon">{VISION.eyebrow}</h3>
          <p className="display mx-auto mt-4 max-w-4xl text-[clamp(1.4rem,3.2vw,2.25rem)] leading-snug font-extrabold text-white">{VISION.text}</p>
        </div>
      </div>

      {/* 3 · Meet the Founder */}
      <div className="bg-paper px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        <article aria-labelledby="founder-name" className="mx-auto grid max-w-6xl overflow-hidden rounded-[var(--radius-card)] bg-white shadow-[var(--shadow-card)] md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          {/* The founder's photograph, with his name and role on a green band below it. */}
          <figure className="relative flex flex-col bg-ink text-white">
            <div className="relative aspect-[4/5] w-full overflow-hidden sm:aspect-[16/11] md:aspect-auto md:min-h-[24rem] md:flex-1">
              <Image
                src={founderPhoto}
                alt={`${FOUNDER.name}, ${FOUNDER.role}`}
                fill
                sizes="(min-width: 768px) 22rem, 100vw"
                quality={80}
                placeholder="blur"
                className="object-cover object-[50%_22%]"
              />
            </div>
            <figcaption className="relative border-t-4 border-neon px-6 py-5">
              <p className="eyebrow text-neon">{FOUNDER.eyebrow}</p>
              <h3 id="founder-name" className="display mt-1.5 text-[1.6rem] leading-tight">
                {FOUNDER.name}
              </h3>
              <p className="mt-1 text-sm font-semibold text-white/80">{FOUNDER.role}</p>
            </figcaption>
          </figure>
          <div className="relative px-6 py-9 sm:px-10 sm:py-12">
            <Quote aria-hidden className="absolute top-6 right-6 size-12 text-sun-soft sm:size-16" strokeWidth={1.5} />
            <p className="pr-14 text-sm font-semibold text-neon-ink sm:pr-20">
              {FOUNDER.name} | {FOUNDER.role}
            </p>
            <div className="mt-4 space-y-4 text-base leading-relaxed text-muted sm:text-[1.05rem]">
              {FOUNDER.paragraphs.map((p, i) => (
                <p key={p} className={i === FOUNDER.paragraphs.length - 1 ? "font-semibold text-ink" : undefined}>
                  {p}
                </p>
              ))}
            </div>
          </div>
        </article>
      </div>
    </section>
  );
}

/** Pre-filled WhatsApp message for the coaching enquiry. */
const COACHING_MESSAGE = `Hi ${site.name}, I'm interested in coaching. Please share the details of the batches, timings and fees.`;

/**
 * Coaching enquiry strip, as stated on the rate card: "All our coaches are state certified and
 * highly experienced in training players for states and nationals." No coach names,
 * certificates or results are shown; none have been provided.
 */
export function CoachingStrip() {
  const coachingHref = whatsappHref(site.contact.whatsapp, COACHING_MESSAGE);
  return (
    <div className="bg-paper px-4 pb-16 sm:px-6 sm:pb-20 lg:px-8">
      <div id="coaching" className="mx-auto flex max-w-6xl scroll-mt-24 flex-col gap-4 rounded-[var(--radius-card)] bg-ink px-5 py-5 text-white sm:px-6 md:flex-row md:items-center md:gap-6">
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
  );
}
