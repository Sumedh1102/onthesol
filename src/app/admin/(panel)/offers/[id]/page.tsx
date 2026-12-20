import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OfferForm } from "@/components/admin/offer-forms";
import { PageHeader, Panel } from "@/components/admin/page-header";
import { Alert } from "@/components/ui/field";
import { todayInTz } from "@/lib/time";
import { uuid } from "@/lib/validation";
import { requireAdmin } from "@/server/auth/guards";
import { getOffer, offerTargets } from "@/server/services/offers";
import { getBookingSettings } from "@/server/settings";

export const metadata = { title: "Edit offer" };

export default async function EditOfferPage({ params }: PageProps<"/admin/offers/[id]">) {
  await requireAdmin();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const [offer, targets, settings] = await Promise.all([getOffer(id), offerTargets(), getBookingSettings()]);
  if (!offer) notFound();
  return (
    <>
      <Link href="/admin/offers" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Offers & Discounts
      </Link>
      <PageHeader eyebrow="Offers & Discounts" title={`Edit · ${offer.name}`} description="Changes apply to bookings made from now on. Bookings that already used this offer keep the price they were charged." />
      <Panel className="max-w-3xl">
        {offer.archivedAt ? (
          <div className="p-5">
            <Alert tone="info" title="This offer is archived">
              Restore it from the offers list before editing it.
            </Alert>
          </div>
        ) : (
          <OfferForm
            offer={{
              id: offer.id,
              name: offer.name,
              discountType: offer.discountType,
              discountBps: offer.discountBps,
              amountOff: offer.amountOff,
              validFrom: offer.validFrom,
              validUntil: offer.validUntil,
              scope: offer.scope,
              sportId: offer.sportId,
              courtId: offer.courtId,
              isActive: offer.isActive,
            }}
            targets={targets}
            today={todayInTz(settings.timezone)}
          />
        )}
      </Panel>
    </>
  );
}
