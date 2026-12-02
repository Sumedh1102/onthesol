/** Human descriptions of when a booking takes place, for hourly bookings and monthly rentals alike. */
import { formatDate, formatPeriod, formatTimeRange } from "@/lib/format";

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
