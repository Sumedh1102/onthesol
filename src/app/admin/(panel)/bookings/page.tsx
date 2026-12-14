import Link from "next/link";
import { Search } from "lucide-react";
import { PageHeader, Panel } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { BookingStatusBadge, PaymentStatusBadge } from "@/components/admin/status-badge";
import { buttonClass } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { bookingDateLabel, bookingKindLabel } from "@/lib/booking/describe";
import { formatMinutes, formatMoney } from "@/lib/format";
import { isValidISODate } from "@/lib/time";
import { listBookings, listSportsAdmin } from "@/server/queries/admin";
import { requireStaff } from "@/server/auth/guards";

export const metadata = { title: "Bookings" };

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

export default async function AdminBookingsPage({ searchParams }: PageProps<"/admin/bookings">) {
  await requireStaff();
  const sp = await searchParams;
  const filters = {
    q: one(sp.q)?.slice(0, 100),
    status: one(sp.status),
    sport: one(sp.sport),
    type: one(sp.type),
    from: one(sp.from) && isValidISODate(one(sp.from)!) ? one(sp.from) : undefined,
    to: one(sp.to) && isValidISODate(one(sp.to)!) ? one(sp.to) : undefined,
    page: Number(one(sp.page) ?? 1) || 1,
  };
  const [result, sports] = await Promise.all([listBookings(filters), listSportsAdmin()]);
  const hrefFor = (page: number) => {
    const p = new URLSearchParams(Object.entries({ ...filters, page: String(page) }).filter(([, v]) => v !== undefined && v !== "") as [string, string][]);
    return `/admin/bookings?${p}`;
  };

  return (
    <>
      <PageHeader title="Bookings" description="Hourly bookings and monthly rentals. Search by reference, customer name, email or phone; open a booking to see its payments and history, or to cancel it. Date filters match any booking playing in that range, so a monthly rental appears for its whole period." />

      <form method="get" className="mb-5 grid gap-3 rounded-[var(--radius-card)] border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-[1.4fr_repeat(5,1fr)_auto]" role="search">
        <label className="relative sm:col-span-2 lg:col-span-1">
          <span className="sr-only">Search bookings</span>
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle" />
          <Input name="q" defaultValue={filters.q} placeholder="SP-…, name, email, phone" className="h-11 pl-10" />
        </label>
        <label>
          <span className="sr-only">Status</span>
          <Select name="status" defaultValue={filters.status ?? ""} className="h-11">
            <option value="">All statuses</option>
            <option value="confirmed">Confirmed / paid</option>
            <option value="pending">Awaiting payment</option>
            <option value="cancelled">Cancelled / refunded</option>
            <option value="expired">Expired holds</option>
          </Select>
        </label>
        <label>
          <span className="sr-only">Sport</span>
          <Select name="sport" defaultValue={filters.sport ?? ""} className="h-11">
            <option value="">All sports</option>
            {sports.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span className="sr-only">Booking type</span>
          <Select name="type" defaultValue={filters.type ?? ""} className="h-11">
            <option value="">All types</option>
            <option value="hourly">Hourly</option>
            <option value="monthly">Monthly (all)</option>
            <option value="monthly-1">Monthly · 1 month</option>
            <option value="monthly-3">Monthly · 3 months</option>
            <option value="monthly-6">Long-term · 6 months</option>
            <option value="monthly-12">Long-term · 12 months</option>
          </Select>
        </label>
        <label>
          <span className="sr-only">From date</span>
          <Input type="date" name="from" defaultValue={filters.from} className="h-11" aria-label="From date" />
        </label>
        <label>
          <span className="sr-only">To date</span>
          <Input type="date" name="to" defaultValue={filters.to} className="h-11" aria-label="To date" />
        </label>
        <div className="flex gap-2">
          <button type="submit" className={buttonClass({ variant: "dark" }, "h-11 flex-1")}>
            Filter
          </button>
          <Link href="/admin/bookings" className={buttonClass({ variant: "ghost" }, "h-11")}>
            Clear
          </Link>
        </div>
      </form>

      <Panel>
        {result.rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[68rem] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-subtle">
                  {["Reference", "Type", "Customer", "Sport", "Court", "Date / period", "Start", "End", "Amount", "Booking", "Payment"].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-semibold first:pl-5">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {result.rows.map((b) => (
                  <tr key={b.id} className="hover:bg-paper">
                    <td className="px-4 py-3 pl-5 font-semibold">
                      <Link href={`/admin/bookings/${b.code}`} className="tabular font-semibold text-neon-ink hover:underline">
                        {b.code}
                      </Link>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Badge tone={b.kind === "MONTHLY" ? "dark" : "neutral"}>{bookingKindLabel(b)}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <span className="block font-medium">{b.customerName}</span>
                      <span className="block text-xs text-muted">{b.customerPhone}</span>
                    </td>
                    <td className="px-4 py-3">{b.sport}</td>
                    <td className="px-4 py-3">{b.court}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {bookingDateLabel(b)}
                      {b.kind === "MONTHLY" ? <span className="block text-xs text-muted">Mon–Sat</span> : null}
                    </td>
                    <td className="tabular px-4 py-3 whitespace-nowrap">{formatMinutes(b.startMinute)}</td>
                    <td className="tabular px-4 py-3 whitespace-nowrap">{formatMinutes(b.endMinute)}</td>
                    <td className="tabular px-4 py-3">
                      {formatMoney(b.total)}
                      {b.discount > 0 ? <span className="block text-xs font-normal text-neon-ink">{b.offerName ?? "Discount"} −{formatMoney(b.discount)}</span> : null}
                    </td>
                    <td className="px-4 py-3">
                      <BookingStatusBadge status={b.status} holdExpiresAt={b.holdExpiresAt} />
                    </td>
                    <td className="px-4 py-3">
                      <PaymentStatusBadge status={b.paymentStatus} refundStatus={b.refundStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-12 text-center text-sm text-muted">No bookings match these filters.</p>
        )}
        <div className="border-t border-line">
          <Pagination page={result.page} pageSize={result.pageSize} total={result.total} hrefFor={hrefFor} />
        </div>
      </Panel>
    </>
  );
}
