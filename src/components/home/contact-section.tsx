import { ArrowUpRight, Clock3, Mail, MapPin, Navigation, Phone } from "lucide-react";
import { ContactValue } from "@/components/site/contact-value";
import { SocialLinks } from "@/components/site/social-links";
import { buttonClass } from "@/components/ui/button";
import { directionsHref, mailHref, site, telHref } from "@/content/site";
import { describeHours, type BookingHours } from "@/lib/booking/rules";

export function ContactSection({ hours }: { hours: BookingHours }) {
  const directions = directionsHref();
  const items = [
    {
      icon: Phone,
      label: "Call",
      content: site.contact.phones.map((p) => (
        <span key={p} className="block">
          <ContactValue value={p} href={telHref(p)} />
        </span>
      )),
    },
    { icon: Mail, label: "Email", content: <ContactValue value={site.contact.email} href={mailHref(site.contact.email)} className="break-all text-neon-ink underline decoration-neon/50 underline-offset-4" /> },
    {
      icon: MapPin,
      label: "Visit",
      content: (
        <>
          {site.contact.addressLines.map((l) => (
            <span key={l} className="block">
              <ContactValue value={l} href={null} />
            </span>
          ))}
          <a href={directions} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-neon-ink hover:underline">
            Get directions <ArrowUpRight aria-hidden className="size-4" />
          </a>
        </>
      ),
    },
    {
      icon: Clock3,
      label: "Opening hours",
      content: (
        <>
          <dl className="space-y-2.5">
            {site.openingHours.map((h) => (
              <div key={h.label}>
                <dt className="text-sm font-normal text-muted">{h.label}</dt>
                <dd className="tabular text-base">{h.text}</dd>
              </div>
            ))}
          </dl>
          <span className="mt-2 block text-sm font-normal text-subtle">Online booking: {describeHours(hours)}, daily</span>
        </>
      ),
    },
  ];

  return (
    <section id="contact" aria-labelledby="contact-title" className="scroll-mt-16 bg-white py-20 sm:py-24">
      <div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-6 lg:grid-cols-[1fr_1.4fr] lg:px-8">
        <div>
          <p className="eyebrow text-neon-ink">Contact</p>
          <h2 id="contact-title" className="display mt-3 text-[clamp(2rem,4.6vw,3.25rem)]">
            Questions?
            <br />
            Talk to us.
          </h2>
          <span aria-hidden className="accent-rule mt-5" />
          <p className="mt-6 max-w-md leading-relaxed text-muted">
            For monthly rentals, coaching or changes to a booking, get in touch. Mention your booking reference (it starts with{" "}
            <span className="font-semibold text-ink">SP-</span>) so we can find it quickly.
          </p>
          <p className="mt-4 max-w-md text-sm text-subtle">Timings and availability are subject to change. Advance booking is recommended.</p>
          <div className="mt-8">
            <p className="eyebrow text-subtle">Follow us</p>
            <SocialLinks withLabels className="mt-3" />
          </div>
        </div>
        <ul className="grid gap-4 self-start sm:grid-cols-2">
          {items.map(({ icon: Icon, label, content }) => (
            <li key={label} className="card p-6 sm:p-7">
              <span className="grid size-10 place-items-center rounded-lg bg-sun-soft text-neon-ink">
                <Icon aria-hidden className="size-5" strokeWidth={1.8} />
              </span>
              <p className="eyebrow mt-5 text-subtle">{label}</p>
              <div className="mt-2 text-[1.05rem] leading-relaxed font-medium">{content}</div>
            </li>
          ))}
        </ul>
      </div>

      {/* The academy on Google Maps (Google's own embed of the listing) with directions. */}
      <div className="mx-auto mt-12 max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="card overflow-hidden" data-testid="location-map">
          <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="relative aspect-[4/3] bg-paper sm:aspect-[16/9] lg:aspect-auto lg:min-h-[24rem]">
              <iframe
                src={site.location.embedUrl}
                title={`${site.name} on Google Maps`}
                className="absolute inset-0 size-full border-0"
                loading="lazy"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
              />
            </div>
            <div className="flex flex-col justify-center gap-5 bg-ink p-6 text-white sm:p-8">
              <div>
                <p className="eyebrow text-neon">Find us</p>
                <p className="display mt-2 text-[1.6rem] leading-tight">{site.name}</p>
                <address className="mt-3 text-sm leading-relaxed text-white/80 not-italic">
                  {site.contact.addressLines.map((l) => (
                    <span key={l} className="block">
                      {l}
                    </span>
                  ))}
                </address>
              </div>
              <div className="flex flex-col gap-2.5 sm:flex-row lg:flex-col">
                <a href={directions} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: "primary", size: "lg" }, "justify-center")} data-testid="get-directions">
                  <Navigation aria-hidden className="size-4" /> Get Directions
                </a>
                <a href={site.location.placeUrl} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: "ghostLight", size: "md" }, "justify-center")}>
                  View on Google Maps <ArrowUpRight aria-hidden className="size-4" />
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
