import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { BlockForm, CourtSettingsForm, DeleteBlockButton } from "@/components/admin/court-forms";
import { PageHeader, Panel } from "@/components/admin/page-header";
import { ScheduleGrid } from "@/components/admin/schedule-grid";
import { Badge } from "@/components/ui/badge";
import { COURT_STATUS_LABEL } from "@/lib/court-status";
import { buttonClass } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { formatDate, formatMoney, formatTimeRange } from "@/lib/format";
import { can } from "@/lib/permissions";
import { addDays, isValidISODate } from "@/lib/time";
import { getCourtAdmin, getScheduleForDate } from "@/server/queries/admin";
import { upcomingBookingCount } from "@/server/services/admin";
import { getBookingSettings, hoursOf } from "@/server/settings";
import { requirePermission } from "@/server/auth/guards";

export async function generateMetadata({ params }: PageProps<"/admin/courts/[slug]">) {
  return { title: `Court · ${(await params).slug}` };
}

export default async function AdminCourtPage({ params, searchParams }: PageProps<"/admin/courts/[slug]">) {
  // ADMIN-only section: supervisors are sent back to the dashboard (the proxy does it too).
  const staff = await requirePermission("courts.view");
  const canEdit = can(staff.role, "courts.edit");
  const { slug } = await params;
  const { date: dateParam } = await searchParams;
  const data = await getCourtAdmin(slug);
  if (!data) notFound();
  const { court, sport, blocks, today } = data;
  const date = typeof dateParam === "string" && isValidISODate(dateParam) ? dateParam : today;
  const [schedule, upcoming, settings] = await Promise.all([getScheduleForDate(date, court.id), upcomingBookingCount(court.id), getBookingSettings()]);

  return (
    <>
      <Link href="/admin/courts" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Courts
      </Link>
      <PageHeader eyebrow={sport.name} title={court.name} actions={<Badge tone={court.status === "ACTIVE" ? "success" : "warning"}>{COURT_STATUS_LABEL[court.status]}</Badge>} />

      <Panel
        title={formatDate(date, "long")}
        actions={
          <form method="get" className="flex items-center gap-2">
            <Link href={`/admin/courts/${slug}?date=${addDays(date, -1)}`} className={buttonClass({ variant: "outline", size: "sm" })} aria-label="Previous day">
              ←
            </Link>
            <Input type="date" name="date" defaultValue={date} className="h-9 w-34 sm:w-40" aria-label="Date" />
            <button type="submit" className={buttonClass({ variant: "dark", size: "sm" })}>
              Go
            </button>
            <Link href={`/admin/courts/${slug}?date=${addDays(date, 1)}`} className={buttonClass({ variant: "outline", size: "sm" })} aria-label="Next day">
              →
            </Link>
          </form>
        }
      >
        <div className="p-3 sm:p-4">
          <ScheduleGrid hours={schedule.hours} courts={schedule.courts} linkCourts={false} />
        </div>
      </Panel>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel title="Block slots">
          <div className="p-5">
            <BlockForm courtId={court.id} today={today} hours={hoursOf(settings)} />
          </div>
        </Panel>

        <div className="space-y-6">
          <Panel title="Current & upcoming blocks">
            {blocks.length ? (
              <ul className="divide-y divide-line">
                {blocks.map(({ block, createdBy }) => (
                  <li key={block.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm">
                    <span>
                      <span className="font-semibold">{block.type === "MAINTENANCE" ? "Maintenance" : "Blocked"}</span>
                      {block.reason ? <span className="text-muted"> · {block.reason}</span> : null}
                      <span className="block text-muted">
                        {block.startDate === block.endDate ? formatDate(block.startDate, "weekday") : `${formatDate(block.startDate, "weekday")} – ${formatDate(block.endDate, "weekday")}`} ·{" "}
                        {block.startMinute !== null && block.endMinute !== null ? formatTimeRange(block.startMinute, block.endMinute) : "Whole day"}
                        {createdBy ? ` · by ${createdBy}` : ""}
                      </span>
                    </span>
                    <DeleteBlockButton blockId={block.id} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-6 text-sm text-muted">No blocks. The court follows its normal hours.</p>
            )}
          </Panel>

          <Panel title={canEdit ? "Court settings & rate card" : "Rate card"}>
            {canEdit ? (
              <div className="p-5">
                <CourtSettingsForm court={court} upcoming={upcoming} sportName={sport.name} />
              </div>
            ) : (
              <div className="space-y-3 p-5 text-sm">
                <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line">
                  {(
                    [
                      ["1 slot (1 hour)", court.price1h],
                      ["2 slots (2 hours)", court.price2h],
                      ...court.longerPrices.map((p, i) => [`${i + 3} slots (${i + 3} hours)`, p] as const),
                      ["Monthly · 1 month", court.monthlyPrice1m],
                      ["Monthly · 3 months", court.monthlyPrice3m],
                      ["Monthly · 6 months", court.monthlyPrice6m],
                      ["Monthly · 12 months", court.monthlyPrice12m],
                    ] as (readonly [string, number | null])[]
                  ).map(([label, value]) => (
                    <div key={label} className="bg-white px-4 py-3">
                      <dt className="text-xs text-subtle">{label}</dt>
                      <dd className="tabular mt-0.5 font-semibold">{value === null ? "—" : formatMoney(value)}</dd>
                    </div>
                  ))}
                </dl>
                <p className="text-muted">Only an administrator can change court prices, status or details.</p>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
