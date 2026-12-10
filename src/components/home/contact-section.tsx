import { ArrowUpRight, Clock3, Mail, MapPin, Phone } from "lucide-react";
import { ContactValue } from "@/components/site/contact-value";
import { SocialLinks } from "@/components/site/social-links";
import { mailHref, mapHref, site, telHref } from "@/content/site";
import { describeHours, type BookingHours } from "@/lib/booking/rules";

export function ContactSection({ hours }: { hours: BookingHours }) {
  const directions = mapHref(site.contact.mapQuery);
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
          {directions ? (
            <a href={directions} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-neon-ink hover:underline">
              Get directions <ArrowUpRight aria-hidden className="size-4" />
            </a>
          ) : null}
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
    </section>
  );
}
