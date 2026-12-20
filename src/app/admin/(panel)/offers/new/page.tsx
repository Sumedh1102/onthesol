import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { OfferForm } from "@/components/admin/offer-forms";
import { PageHeader, Panel } from "@/components/admin/page-header";
import { todayInTz } from "@/lib/time";
import { requireAdmin } from "@/server/auth/guards";
import { offerTargets } from "@/server/services/offers";
import { getBookingSettings } from "@/server/settings";

export const metadata = { title: "Create offer" };

export default async function NewOfferPage() {
  await requireAdmin();
  const [targets, settings] = await Promise.all([offerTargets(), getBookingSettings()]);
  return (
    <>
      <Link href="/admin/offers" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Offers & Discounts
      </Link>
      <PageHeader eyebrow="Offers & Discounts" title="Create offer" description="Set the discount, the booking dates it covers and which sports or courts it applies to." />
      <Panel className="max-w-3xl">
        <OfferForm targets={targets} today={todayInTz(settings.timezone)} />
      </Panel>
    </>
  );
}
