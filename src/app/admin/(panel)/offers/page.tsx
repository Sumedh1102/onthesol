import { Plus } from "lucide-react";
import Link from "next/link";
import { OfferRowActions } from "@/components/admin/offer-forms";
import { PageHeader, Panel } from "@/components/admin/page-header";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { Alert } from "@/components/ui/field";
import { formatDate } from "@/lib/format";
import { offerValueLabel, OFFER_STATUS_LABELS, scopeLabel, type OfferStatus } from "@/lib/offers";
import { requireAdmin } from "@/server/auth/guards";
import { listOffers } from "@/server/services/offers";

export const metadata = { title: "Offers & Discounts" };

const STATUS_TONE: Record<OfferStatus, BadgeTone> = {
  ACTIVE: "success",
  SCHEDULED: "info",
  EXPIRED: "neutral",
  INACTIVE: "warning",
  ARCHIVED: "neutral",
};

const NOTICES: Record<string, string> = {
  created: "Offer created. It applies automatically to bookings in its dates while it is active.",
  updated: "Offer saved. Changes apply to new bookings; existing bookings keep their price.",
};

export default async function AdminOffersPage({ searchParams }: PageProps<"/admin/offers">) {
  await requireAdmin();
  const { notice } = await searchParams;
  const { today, offers } = await listOffers();
  const live = offers.filter((o) => o.status === "ACTIVE").length;
  const scheduled = offers.filter((o) => o.status === "SCHEDULED").length;

  return (
    <>
      <PageHeader
        eyebrow="Administrators only"
        title="Offers & Discounts"
        description="Percentage or fixed-amount (₹) discounts on hourly bookings of 2 or more hours booked together. The discount comes off the 2nd hour onwards; the first hour is always full price, and a 1-hour booking gets no offer. An active offer applies automatically to bookings whose date falls within its validity period; when several apply, the customer gets the one that saves the most — discounts never stack."
        actions={
          <Link href="/admin/offers/new" className={buttonClass({ variant: "primary", size: "lg" })}>
            <Plus aria-hidden className="size-4" strokeWidth={2.5} /> Create New Offer
          </Link>
        }
      />

      {typeof notice === "string" && NOTICES[notice] ? (
        <Alert tone="success" className="mb-6">
          {NOTICES[notice]}
        </Alert>
      ) : null}

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {[
          ["Live today", live, `Applying to bookings dated ${formatDate(today, "medium")}`],
          ["Scheduled", scheduled, "Active offers that start later"],
          ["All offers", offers.length, "Including inactive, expired and archived"],
        ].map(([label, value, hint]) => (
          <div key={label as string} className="rounded-[var(--radius-card)] border border-line bg-white px-5 py-4">
            <p className="eyebrow text-subtle">{label}</p>
            <p className="display tabular mt-1 text-[2rem] leading-none">{value}</p>
            <p className="mt-1 text-xs text-muted">{hint}</p>
          </div>
        ))}
      </div>

      <Panel title={`Offers (${offers.length})`}>
        {offers.length ? (
          <>
            {/* Desktop and tablet: table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-subtle">
                    {["Offer Name", "Discount", "Valid From", "Valid Until", "Applies to", "Status", "Bookings", "Action"].map((h) => (
                      <th key={h} scope="col" className={`px-5 py-3 font-medium whitespace-nowrap ${h === "Discount" || h === "Bookings" ? "text-right" : ""} ${h === "Action" ? "text-right" : ""}`}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {offers.map((o) => (
                    <tr key={o.id} className={o.status === "ARCHIVED" || o.status === "EXPIRED" ? "align-middle text-muted" : "align-middle"}>
                      <td className="px-5 py-3 font-semibold text-ink">{o.name}</td>
                      <td className="tabular px-5 py-3 text-right font-bold text-ink">{offerValueLabel(o)}</td>
                      <td className="px-5 py-3 whitespace-nowrap">{formatDate(o.validFrom, "medium")}</td>
                      <td className="px-5 py-3 whitespace-nowrap">{formatDate(o.validUntil, "medium")}</td>
                      <td className="px-5 py-3">{scopeLabel(o, { sport: o.sportName, court: o.courtName })}</td>
                      <td className="px-5 py-3">
                        <Badge tone={STATUS_TONE[o.status]}>{OFFER_STATUS_LABELS[o.status]}</Badge>
                      </td>
                      <td className="tabular px-5 py-3 text-right">{o.bookingCount}</td>
                      <td className="px-5 py-3">
                        <OfferRowActions offer={{ id: o.id, name: o.name, isActive: o.isActive, archived: !!o.archivedAt, bookingCount: o.bookingCount }} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Phones: cards */}
            <ul className="divide-y divide-line md:hidden">
              {offers.map((o) => (
                <li key={o.id} className="space-y-3 px-5 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold">{o.name}</p>
                      <p className="mt-0.5 text-xs text-muted">{scopeLabel(o, { sport: o.sportName, court: o.courtName })}</p>
                    </div>
                    <span className="display tabular text-[1.6rem] leading-none text-neon-ink">{offerValueLabel(o)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Badge tone={STATUS_TONE[o.status]}>{OFFER_STATUS_LABELS[o.status]}</Badge>
                    <span>
                      {formatDate(o.validFrom, "medium")} – {formatDate(o.validUntil, "medium")}
                    </span>
                    <span>· {o.bookingCount} bookings</span>
                  </div>
                  <OfferRowActions offer={{ id: o.id, name: o.name, isActive: o.isActive, archived: !!o.archivedAt, bookingCount: o.bookingCount }} />
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="px-5 py-10 text-center">
            <p className="font-semibold">No offers yet</p>
            <p className="mt-1 text-sm text-muted">Create one to give customers a percentage off hourly bookings on chosen dates.</p>
            <Link href="/admin/offers/new" className={buttonClass({ variant: "primary", size: "md" }, "mt-4")}>
              <Plus aria-hidden className="size-4" /> Create New Offer
            </Link>
          </div>
        )}
        <p className="border-t border-line px-5 py-3 text-xs text-subtle">
          Status is worked out from today&apos;s date ({formatDate(today, "medium")}, India time): <strong>Scheduled</strong> before its first day, <strong>Active</strong> during it,{" "}
          <strong>Expired</strong> after it. Offers used by bookings can be archived but not deleted.
        </p>
      </Panel>
    </>
  );
}
