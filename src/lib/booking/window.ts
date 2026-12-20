/**
 * Which dates customers can book by the hour. Pure and shared: the booking service enforces it
 * on every availability request and booking (so calling the API directly can't get round it),
 * and the booking page uses the same window to draw its date strip.
 *
 * - The current calendar month is always open, from today to its last day.
 * - The next calendar month opens 3 calendar days before it starts and is then open in full:
 *   January bookings open on 29 December, February on 29 January, March on 26 February
 *   (27 February in a leap year).
 * - "Today" is the date in Asia/Kolkata (the caller passes it in).
 *
 * Monthly and long-term rental plans have their own rule (src/lib/booking/monthly.ts); this one
 * applies to hourly bookings only.
 */
import { formatDate, formatMonth } from "@/lib/format";
import { addDays, addMonths, endOfMonth, startOfMonth } from "@/lib/time";

/** Hourly bookings for a month open this many calendar days before the month starts. */
export const HOURLY_OPENS_DAYS_BEFORE = 3;

/** The date hourly booking opens for the month that starts on (or contains) `monthStart`. */
export function hourlyOpeningDate(monthStart: string): string {
  return addDays(startOfMonth(monthStart), -HOURLY_OPENS_DAYS_BEFORE);
}

export type HourlyWindow = {
  today: string;
  /** The last date that can be booked today. */
  lastDate: string;
  /** The next calendar month: its first day, when it opens and whether it is open yet. */
  nextMonth: { startDate: string; opensOn: string; isOpen: boolean };
};

/** The hourly booking window as seen on `today` (YYYY-MM-DD, Asia/Kolkata). */
export function hourlyBookingWindow(today: string): HourlyWindow {
  const startDate = addMonths(startOfMonth(today), 1);
  const opensOn = hourlyOpeningDate(startDate);
  const isOpen = today >= opensOn;
  return { today, lastDate: isOpen ? endOfMonth(startDate) : endOfMonth(today), nextMonth: { startDate, opensOn, isOpen } };
}

/** Why `date` can't be booked by the hour on `today`, or null when it can. */
export function hourlyDateError(date: string, today: string): string | null {
  if (date < today) return "That date has already passed. Please choose today or a later date.";
  const window = hourlyBookingWindow(today);
  if (date <= window.lastDate) return null;
  const { startDate, opensOn } = window.nextMonth;
  if (startOfMonth(date) === startDate) return `Bookings for ${formatMonth(startDate)} open on ${formatDate(opensOn, "long")}.`;
  return `Courts can be booked up to ${formatDate(window.lastDate, "long")}. Bookings for each month open ${HOURLY_OPENS_DAYS_BEFORE} days before it starts.`;
}
