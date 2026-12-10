/**
 * The facility's booking rules. Pure and shared: the booking service enforces them (with the
 * database trigger in drizzle/0005_rental_pricing.sql as a backstop) and the booking UI uses
 * them for instant feedback. Keep the two in sync if a rule ever changes.
 *
 * - Bookings last one or two hours and start on the hour (the rate card has a one-hour and a
 *   two-hour price).
 * - Bookings lie within the booking hours. These are a setting (`booking` settings row,
 *   editable in /admin/courts), defaulting to 6:00 AM – 12:00 AM (midnight). Midnight is the
 *   end of the booking day (minute 1440): the last 2-hour booking is 10 PM – 12 AM and the last
 *   1-hour booking 11 PM – 12 AM. Bookings never cross midnight.
 * - There is no sport-specific closure. (An earlier demo closed badminton 5–7 PM for academy
 *   sessions; the facility hasn't confirmed that. Recurring closures are court blocks in
 *   /admin/courts.)
 */
import { formatMinutes } from "@/lib/format";

/** Bookings start on the hour. */
export const SLOT_STEP_MINUTES = 60;
/** One-hour and two-hour bookings. */
export const DURATIONS = [60, 120] as const;
export type Duration = (typeof DURATIONS)[number];

/** Display order of the known sports (sports themselves come from the database). */
export const SPORT_SLUGS = ["badminton", "pickleball", "basketball", "table-tennis"] as const;
export type SportSlug = (typeof SPORT_SLUGS)[number];

/** The daily window in which courts can be booked (minutes from midnight, Asia/Kolkata). */
export type BookingHours = { openMinute: number; closeMinute: number };

/** Minute 1440: midnight at the end of the booking day. */
export const END_OF_DAY = 24 * 60;

/** 6:00 AM – 12:00 AM (midnight). The same defaults are in the rules trigger (drizzle/0008_operating_hours_plans.sql). */
export const DEFAULT_BOOKING_HOURS: BookingHours = { openMinute: 6 * 60, closeMinute: END_OF_DAY };

/**
 * Booking hours from a stored settings document, or the defaults when they are missing or
 * invalid. Valid = whole hours, open < close, at least one hour apart, within one day.
 * The database trigger (enforce_booking_rules) applies exactly the same check to the same row,
 * so the application and the database never disagree about the hours.
 */
export function normalizeBookingHours(raw: { openMinute?: unknown; closeMinute?: unknown } | null | undefined): BookingHours {
  const open = raw?.openMinute === undefined ? DEFAULT_BOOKING_HOURS.openMinute : raw.openMinute;
  const close = raw?.closeMinute === undefined ? DEFAULT_BOOKING_HOURS.closeMinute : raw.closeMinute;
  if (
    typeof open === "number" &&
    typeof close === "number" &&
    Number.isInteger(open) &&
    Number.isInteger(close) &&
    open >= 0 &&
    close <= 24 * 60 &&
    open % 60 === 0 &&
    close % 60 === 0 &&
    close - open >= 60
  ) {
    return { openMinute: open, closeMinute: close };
  }
  return { ...DEFAULT_BOOKING_HOURS };
}

export function isDuration(value: number): value is Duration {
  return (DURATIONS as readonly number[]).includes(value);
}

/** Every start time offered for a duration: on the hour, finishing by closing time. */
export function startTimes(duration: Duration, hours: BookingHours = DEFAULT_BOOKING_HOURS): number[] {
  const out: number[] = [];
  for (let s = hours.openMinute; s + duration <= hours.closeMinute; s += SLOT_STEP_MINUTES) out.push(s);
  return out;
}

/** The hour marks of a day's booking window, e.g. 6 AM … 11 PM for 6 AM – midnight. */
export function hourMarks(hours: BookingHours = DEFAULT_BOOKING_HOURS): number[] {
  const out: number[] = [];
  for (let m = hours.openMinute; m < hours.closeMinute; m += 60) out.push(m);
  return out;
}

/** "6:00 AM – 12:00 AM (midnight)". */
export function describeHours(hours: BookingHours): string {
  return `${formatMinutes(hours.openMinute)} – ${describeClosing(hours.closeMinute)}`;
}

/** Closing time in words; minute 1440 reads "12:00 AM (midnight)". */
export function describeClosing(closeMinute: number): string {
  return closeMinute === END_OF_DAY ? "12:00 AM (midnight)" : formatMinutes(closeMinute);
}

export type RuleViolation =
  | { code: "INVALID_DURATION"; message: string }
  | { code: "OUTSIDE_HOURS"; message: string }
  | { code: "MISALIGNED"; message: string };

/**
 * Checks the fixed rules for a slot (not availability, dates or prices). Returns the first
 * rule the slot breaks, or null when it is allowed.
 */
export function checkSlotRules(startMinute: number, duration: number, hours: BookingHours = DEFAULT_BOOKING_HOURS): RuleViolation | null {
  if (!Number.isInteger(startMinute) || !isDuration(duration)) {
    return { code: "INVALID_DURATION", message: "Bookings are for one or two hours." };
  }
  const endMinute = startMinute + duration;
  if (startMinute < hours.openMinute || endMinute > hours.closeMinute) {
    return {
      code: "OUTSIDE_HOURS",
      message: `Courts can be booked between ${formatMinutes(hours.openMinute)} and ${describeClosing(hours.closeMinute)}, and every booking must end by ${describeClosing(hours.closeMinute)}.`,
    };
  }
  if (startMinute % SLOT_STEP_MINUTES !== 0) {
    return { code: "MISALIGNED", message: "Bookings start on the hour." };
  }
  return null;
}
