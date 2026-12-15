import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { BookLink } from "@/components/booking/selection-context";
import { SportIcon } from "@/components/booking/sport-icon";
import { buttonClass } from "@/components/ui/button";
import { mailHref, site, telHref } from "@/content/site";
import { twoHourSaving } from "@/lib/booking/engine";
import { formatMoney } from "@/lib/format";
import { HOURLY_TERMS, MONTHLY_TERMS, monthlySavings, multiHourRate, tariffRows, type TariffRow } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import type { PublicCourt } from "@/server/queries/public";
import { SectionHeading } from "./section-heading";

/** The rate card's "Important notes", word for word. */
export const RENTAL_NOTES = [
  { text: "Monthly rentals are valid from Monday to Saturday." },
  { text: "Timings and availability are subject to change." },
  { text: "Advance booking is recommended." },
  { text: "Terms and conditions apply.", href: "/terms" },
] as const;

/** Where "Enquire" goes: email (with a subject) or phone once they are set, else the contact section. */
export function enquiryHref(subject: string) {
  return mailHref(site.contact.email, subject) ?? telHref(site.contact.phone) ?? "/#contact";
}

const price = (v: number | null) => (v === null ? "—" : formatMoney(v));
const rowName = (row: TariffRow) => `${row.sportName}${row.courtLabel ? ` ${row.courtLabel}` : ""}`;

function RowLabel({ row }: { row: TariffRow }) {
  return (
    <span className="flex items-start gap-3">
      <SportIcon sport={row.sportSlug} className="mt-0.5 size-7 shrink-0 text-neon" />
      <span className="min-w-0">
        <span className="display block text-[1.45rem] leading-none">{row.sportName}</span>
        {row.courtLabel || row.surface ? <span className="mt-1.5 block text-sm font-semibold">{[row.courtLabel, row.surface].filter(Boolean).join(" – ")}</span> : null}
        {row.sportSlug === "pickleball" ? <span className="mt-1 block text-xs text-muted">Paddle included · ball purchased separately</span> : null}
      </span>
    </span>
  );
}

/**
 * Longer bookings: "3+ hours ₹450/hour" when every package is the same hourly rate, else
 * "3 hours ₹1,450" for each longer package of a row (none when the court has none).
 */
function LongerPackages({ row, className }: { row: TariffRow; className?: string }) {
  const rate = multiHourRate(row);
  if (rate === null && !row.longerPrices.length) return null;
  if (rate !== null) {
    return (
      <span className={cn("block text-[0.72rem] font-semibold text-muted", className)}>
        <span className="block whitespace-nowrap">
          3+ hours <span className="tabular text-ink">{formatMoney(rate)}/hour</span>
        </span>
      </span>
    );
  }
  return (
    <span className={cn("block text-[0.72rem] font-semibold text-muted", className)}>
      {row.longerPrices.map((p, i) => (
        <span key={i} className="block whitespace-nowrap">
          {i + 3} hours <span className="tabular text-ink">{formatMoney(p)}</span>
        </span>
      ))}
    </span>
  );
}

function bookTarget(row: TariffRow) {
  const bookable = row.courts.filter((c) => c.bookable);
  if (!bookable.length) return null;
  // A row that is one court of a sport books that court; a sport-wide row books the sport.
  return row.courtLabel && bookable.length === 1 ? { sport: row.sportSlug, court: bookable[0]!.slug } : { sport: row.sportSlug };
}

/** Desktop: one aligned table with hourly and monthly column groups. */
function PricingTable({ rows }: { rows: TariffRow[] }) {
  return (
    <div className="hidden overflow-hidden rounded-[var(--radius-card)] border border-line bg-white shadow-[var(--shadow-card)] lg:block">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">Court rental prices in Indian rupees: hourly rental (package prices for 1, 2 or more consecutive hours) and monthly rental plans (Monday to Saturday)</caption>
        <colgroup>
          <col className="w-[28%]" />
          <col span={2} className="bg-paper/70" />
          <col span={4} />
          <col className="w-[9rem]" />
        </colgroup>
        <thead className="bg-ink text-white">
          <tr>
            <th scope="col" rowSpan={2} className="eyebrow px-6 py-4 align-bottom text-ink-subtle">
              Sport / court
            </th>
            <th scope="colgroup" colSpan={2} className="border-l border-ink-line px-4 pt-4 pb-1 text-center">
              <span className="eyebrow text-neon">Hourly rental</span>
              <span className="block text-[0.7rem] text-ink-subtle">Book online</span>
            </th>
            <th scope="colgroup" colSpan={4} className="border-l border-ink-line px-4 pt-4 pb-1 text-center">
              <span className="eyebrow">Monthly rental</span>
              <span className="block text-[0.7rem] text-ink-subtle">Monday – Saturday · book online</span>
            </th>
            <th scope="col" rowSpan={2} className="border-l border-ink-line px-4">
              <span className="sr-only">Book</span>
            </th>
          </tr>
          <tr className="text-[0.72rem] font-semibold tracking-[0.12em] text-ink-muted uppercase">
            {HOURLY_TERMS.map((t, i) => (
              <th key={t.key} scope="col" className={cn("px-2 pt-1 pb-3 text-center whitespace-nowrap", i === 0 && "border-l border-ink-line")}>
                {t.label}
              </th>
            ))}
            {MONTHLY_TERMS.map((t, i) => (
              <th key={t.key} scope="col" className={cn("px-2 pt-1 pb-3 text-center whitespace-nowrap", i === 0 && "border-l border-ink-line")}>
                {t.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => {
            const target = bookTarget(row);
            const saving = twoHourSaving(row);
            const planSavings = monthlySavings(row.monthly);
            return (
              <tr key={row.key} id={`price-${row.key.replace(/[^a-z0-9-]/g, "-")}`}>
                <th scope="row" className="px-6 py-5 font-normal">
                  <RowLabel row={row} />
                </th>
                <td className="border-l border-line px-4 py-5 text-center">
                  <span className="tabular text-xl font-bold">{formatMoney(row.price1h)}</span>
                </td>
                <td className="px-4 py-5 text-center">
                  <span className="tabular block text-xl font-bold">{formatMoney(row.price2h)}</span>
                  {saving > 0 ? <span className="mt-1 block text-[0.7rem] font-bold text-neon-ink">Save {formatMoney(saving)}</span> : null}
                  <LongerPackages row={row} className="mt-1.5" />
                </td>
                {MONTHLY_TERMS.map((t, i) => (
                  <td key={t.key} className={cn("px-4 py-5 text-center", i === 0 && "border-l border-line")}>
                    <span className="tabular text-[1.05rem] font-semibold text-ink">{price(row.monthly[t.key])}</span>
                    {planSavings[t.key] !== null ? <span className="mt-0.5 block text-[0.7rem] font-bold text-neon-ink">Save {formatMoney(planSavings[t.key]!)}</span> : null}
                  </td>
                ))}
                <td className="border-l border-line px-4 py-5 text-center">
                  {target ? (
                    <BookLink {...target} className={buttonClass({ variant: "dark", size: "sm" })} aria-label={`Book ${rowName(row)}`}>
                      Book <ArrowRight aria-hidden className="size-3.5" />
                    </BookLink>
                  ) : (
                    <span className="text-xs text-subtle">{row.courts.every((c) => c.comingSoon) ? "Coming soon" : "Unavailable"}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Phones and tablets: one card per rate-card row. */
function PricingCards({ rows }: { rows: TariffRow[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:hidden">
      {rows.map((row) => {
        const target = bookTarget(row);
        const saving = twoHourSaving(row);
        const planSavings = monthlySavings(row.monthly);
        return (
          <li key={row.key} className="flex flex-col card">
            <div className="border-b border-line p-5">
              <RowLabel row={row} />
            </div>
            <dl className="grid grid-cols-2 divide-x divide-line border-b border-line">
              {HOURLY_TERMS.map((t) => (
                <div key={t.key} className="px-5 py-4">
                  <dt className="eyebrow text-[0.66rem] text-subtle">{t.label}</dt>
                  <dd className="tabular mt-1 text-2xl font-bold">{formatMoney(row[t.key])}</dd>
                  {t.key === "price2h" && saving > 0 ? <dd className="mt-0.5 text-xs font-bold text-neon-ink">Save {formatMoney(saving)}</dd> : null}
                </div>
              ))}
            </dl>
            {row.longerPrices.length || multiHourRate(row) !== null ? (
              <div className="border-b border-line px-5 py-3">
                <LongerPackages row={row} />
              </div>
            ) : null}
            <div className="px-5 pt-4 pb-5">
              <p className="eyebrow text-[0.66rem] text-subtle">Monthly · Mon – Sat</p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                {MONTHLY_TERMS.map((t) => (
                  <div key={t.key} className="flex items-baseline justify-between gap-2 border-b border-line pb-2">
                    <dt className="text-[0.74rem] whitespace-nowrap text-muted">{t.label}</dt>
                    <dd className="text-right whitespace-nowrap">
                      <span className="tabular block text-[0.92rem] leading-tight font-bold">{price(row.monthly[t.key])}</span>
                      {planSavings[t.key] !== null ? <span className="block text-[0.7rem] leading-tight font-bold text-neon-ink">Save {formatMoney(planSavings[t.key]!)}</span> : null}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="mt-auto grid grid-cols-2 gap-2.5 px-5 pb-5">
              <a href={enquiryHref(`Monthly rental enquiry: ${rowName(row)}`)} className={buttonClass({ variant: "outline", size: "md" })}>
                Enquire
              </a>
              {target ? (
                <BookLink {...target} className={buttonClass({ variant: "dark", size: "md" })} aria-label={`Book ${rowName(row)} by the hour`}>
                  Book hourly <ArrowRight aria-hidden className="size-4" />
                </BookLink>
              ) : (
                <span className={buttonClass({ variant: "outline", size: "md" }, "pointer-events-none opacity-50")}>{row.courts.every((c) => c.comingSoon) ? "Coming soon" : "Unavailable"}</span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function RentalPricing({ courts }: { courts: PublicCourt[] }) {
  const rows = tariffRows(courts);
  return (
    <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-16 bg-paper py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          id="pricing-title"
          eyebrow="Court rentals"
          title="Court Rental Pricing"
          intro="Book a court by the hour, or rent your regular slot for 1, 3, 6 or 12 months — all online. The same price applies at every time of day."
        />

        <div className="mt-12">
          {rows.length ? (
            <>
              <PricingTable rows={rows} />
              <PricingCards rows={rows} />
            </>
          ) : (
            <p className="rounded-[var(--radius-card)] border border-dashed border-line-strong p-8 text-center text-muted">Prices will be published soon.</p>
          )}
        </div>
        <p className="mt-4 text-xs text-subtle">All prices in Indian rupees. Hourly prices are package prices for the whole booking (two consecutive hours cost the 2-hour price, not two 1-hour prices). Book as many consecutive hours as are free; a length without its own package is charged the best combination of the packages shown.</p>

        {/* Hourly or monthly: what to do next. */}
        <div className="mt-12 grid gap-5 md:grid-cols-2">
          <div className="surface-dark flex flex-col items-start rounded-[var(--radius-card)] bg-ink p-6 text-white shadow-[var(--shadow-card)] sm:p-8">
            <p className="eyebrow text-neon">Hourly rental</p>
            <h3 className="display mt-3 text-[1.75rem]">Book online in minutes</h3>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-ink-muted">
              Choose a sport, court, date and how many consecutive one-hour slots you need, and pay securely with Razorpay. Your court is confirmed as soon as the payment is verified.
            </p>
            <BookLink type="hourly" className={buttonClass({ variant: "primary", size: "lg" }, "mt-6")}>
              Book by the hour <ArrowRight aria-hidden className="size-4" />
            </BookLink>
          </div>
          <div className="card flex flex-col items-start p-6 sm:p-8">
            <p className="eyebrow text-neon-ink">Monthly &amp; long-term rental</p>
            <h3 className="display mt-3 text-[1.75rem]">Your slot, every week</h3>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-muted">
              Reserve the same hour every Monday to Saturday for 1, 3, 6 or 12 months and pay online. Rentals start on the 1st of the month; booking opens 3 days before it begins.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <BookLink type="monthly" className={buttonClass({ variant: "dark", size: "lg" })}>
                Book monthly <ArrowRight aria-hidden className="size-4" />
              </BookLink>
              <a href={enquiryHref("Monthly court rental enquiry")} className={buttonClass({ variant: "outline", size: "lg" })}>
                Enquire
              </a>
            </div>
          </div>
        </div>

        {/* Important notes from the rate card. */}
        <div className="mt-12">
          <h3 className="eyebrow text-subtle">Important notes</h3>
          <ul className="mt-4 grid gap-x-8 gap-y-3 border-t border-line pt-5 sm:grid-cols-2 lg:grid-cols-4">
            {RENTAL_NOTES.map((note, i) => (
              <li key={note.text} className="flex gap-3 text-sm leading-relaxed">
                <span aria-hidden className="tabular font-semibold text-neon-ink">
                  {String(i + 1).padStart(2, "0")}
                </span>
                {"href" in note ? (
                  <Link href={note.href} className="underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-neon">
                    {note.text}
                  </Link>
                ) : (
                  <span>{note.text}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
