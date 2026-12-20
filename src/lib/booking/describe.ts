/** Human descriptions of when a booking takes place, for hourly bookings and monthly rentals alike. */
import { formatDate, formatMoney, formatPeriod, formatTimeRange } from "@/lib/format";
import { formatPercent, offerSnapshotLabel, type DiscountType } from "@/lib/offers";

export type BookingWhen = { kind?: "HOURLY" | "MONTHLY" | string; date: string; endDate?: string | null; planMonths?: number | null; startMinute: number; endMinute: number };

export function isMonthlyBooking(b: Pick<BookingWhen, "kind">): boolean {
  return b.kind === "MONTHLY";
}

/** "Tue, 5 Jan" / "January 2027" / "January – March 2027". */
export function bookingDateLabel(b: BookingWhen, style: "weekday" | "long" | "medium" = "weekday"): string {
  return isMonthlyBooking(b) ? formatPeriod(b.date, b.endDate ?? b.date) : formatDate(b.date, style);
}

/** "7:00 AM – 8:00 AM" or "7:00 AM – 8:00 AM, Monday to Saturday". */
export function bookingTimeLabel(b: BookingWhen): string {
  const time = formatTimeRange(b.startMinute, b.endMinute);
  return isMonthlyBooking(b) ? `${time}, Monday to Saturday` : time;
}

/** "1-month rental" / "3-month rental" / "Hourly". */
export function bookingKindLabel(b: Pick<BookingWhen, "kind" | "planMonths">): string {
  return isMonthlyBooking(b) ? `${b.planMonths ?? 1}-month rental` : "Hourly";
}

/** One line: "Badminton Court 1 · Tue, 5 Jan · 7:00 AM – 8:00 AM". */
export function bookingSummary(courtName: string, b: BookingWhen): string {
  return `${courtName} · ${bookingDateLabel(b)} · ${bookingTimeLabel(b)}`;
}

/** "3 slots (3 hours)" for an hourly booking; null for monthly rentals. */
export function bookingSlotsLabel(b: Pick<BookingWhen, "kind" | "startMinute" | "endMinute">): string | null {
  if (isMonthlyBooking(b)) return null;
  const slots = Math.round((b.endMinute - b.startMinute) / 60);
  return `${slots} ${slots === 1 ? "slot" : "slots"} (${slots} ${slots === 1 ? "hour" : "hours"})`;
}

export type BookingAmounts = {
  subtotal: number;
  discount: number;
  total: number;
  offerName?: string | null;
  offerDiscountType?: DiscountType | null;
  offerDiscountBps?: number | null;
  offerAmountOff?: number | null;
};

/**
 * The stored price breakdown of a booking: base amount, the offer discount (when there was one)
 * and the amount charged. Older bookings without a discount show just the amount.
 */
export function bookingPriceRows(b: BookingAmounts, labels: { total?: string; detailed?: boolean } = {}): [string, string][] {
  if (!b.discount) return labels.detailed ? [["Base amount", formatMoney(b.subtotal)], ["Discount", "None"], [labels.total ?? "Amount", formatMoney(b.total)]] : [[labels.total ?? "Amount", formatMoney(b.total)]];
  const offer = offerSnapshotLabel(b);
  const type = b.offerDiscountType ?? (b.offerDiscountBps ? "PERCENT" : null);
  // Admin view: the offer's type and value as well (the discount itself only covers the hours after the first).
  const terms: [string, string][] =
    labels.detailed && type
      ? [
          ["Discount type", type === "FIXED" ? "Fixed amount (once per booking)" : "Percentage"],
          ["Discount value", type === "FIXED" ? formatMoney(b.offerAmountOff ?? 0) : formatPercent(b.offerDiscountBps ?? 0)],
        ]
      : [];
  return [
    ["Base amount", formatMoney(b.subtotal)],
    ...terms,
    [labels.detailed ? `Discount · ${offer}` : offer, `−${formatMoney(b.discount)}`],
    [labels.total ?? "Final amount", formatMoney(b.total)],
  ];
}
