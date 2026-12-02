import { ArrowRight, Radio } from "lucide-react";
import Image from "next/image";
import heroCourt from "@/assets/images/hero-court.webp";
import { BookLink } from "@/components/booking/selection-context";
import { buttonClass } from "@/components/ui/button";

/** "Ready to Play?" band over the hall, leading into the booking section. */
export function PlayCta() {
  return (
    <section aria-labelledby="play-title" className="relative isolate overflow-hidden bg-ink py-16 text-white sm:py-20">
      <Image src={heroCourt} alt="" fill sizes="100vw" quality={70} placeholder="blur" className="-z-10 object-cover object-[50%_70%]" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-ink-2/85" />
      <div className="mx-auto flex max-w-7xl flex-col items-center px-4 text-center sm:px-6 lg:px-8">
        <p className="eyebrow flex items-center gap-2 text-neon">
          <Radio aria-hidden className="size-4" /> Live court availability
        </p>
        <h2 id="play-title" className="display mt-3 text-[clamp(2.2rem,5vw,3.5rem)]">
          Ready to Play?
        </h2>
        <p className="mt-3 max-w-xl text-white/80">Check real-time availability and book your court in a few taps — by the hour or by the month.</p>
        <BookLink className={buttonClass({ variant: "primary", size: "lg" }, "mt-8")}>
          Book a Court Now <ArrowRight aria-hidden className="size-4" />
        </BookLink>
      </div>
    </section>
  );
}
