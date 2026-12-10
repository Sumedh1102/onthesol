/**
 * Monthly court rentals: pure rules shared by the booking service (authoritative), the API and
 * the booking UI. The database mirrors the shape rules (whole calendar months, a 1-hour slot,
 * Monday–Saturday days) in drizzle/0007_monthly_bookings.sql; keep them in sync.
 *
 * - A rental is the same 1-hour slot every Monday–Saturday for 1, 3, 6 or 12 whole calendar
 *   months (Sundays stay open for hourly bookings — the rate card's "Monday to Saturday").
 *   6 and 12 months are the long-term plans.
 * - Prices are the court's rate-card plan prices (monthly_price_1m / 3m / 6m / 12m in the
 *   database). A plan whose price isn't set on a court can't be booked on that court.
 * - Booking for a month opens 3 calendar days before it begins (Asia/Kolkata) and closes when
 *   the month begins, so customers never pay for days that have already gone.
 *   January 2027 opens on 29 December 2026; March 2027 on 26 February 2027.
 */
import { formatDate, formatMonth } from "@/lib/format";
import { addDays, addMonths, dayOfWeek, dateRange, endOfMonth, startOfMonth } from "@/lib/time";

export const MONTHLY_PLANS = [
  { months: 1, key: "monthlyPrice1m", label: "1 Month" },
  { months: 3, key: "monthlyPrice3m", label: "3 Months" },
  { months: 6, key: "monthlyPrice6m", label: "6 Months" },
  { months: 12, key: "monthlyPrice12m", label: "12 Months" },
] as const;

/** Plan lengths in months, e.g. for validation messages: [1, 3, 6, 12]. */
export const PLAN_MONTHS = MONTHLY_PLANS.map((p) => p.months);

/** "1 month" / "12 months". */
export function planLabel(months: number): string {
  return `${months} ${months === 1 ? "month" : "months"}`;
}

export type MonthlyPlanMonths = (typeof MONTHLY_PLANS)[number]["months"];
export type MonthlyPriceKey = (typeof MONTHLY_PLANS)[number]["key"];

/** Booking for a month opens this many calendar days before the month starts. */
export const MONTHLY_OPENS_DAYS_BEFORE = 3;
/** A monthly rental is one slot of this length every playing day. */
export const MONTHLY_SLOT_MINUTES = 60;

export function isMonthlyPlan(months: number): months is MonthlyPlanMonths {
  return MONTHLY_PLANS.some((p) => p.months === months);
}

/** "2027-01" → "2027-01-01"; null for anything that isn't a valid year-month. */
export function monthStartFromKey(key: string): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) return null;
  return `${key}-01`;
}

export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

/** First and last day of a rental of `months` months starting on the 1st of `startMonth`. */
export function rentalPeriod(startMonth: string, months: number) {
  const startDate = startOfMonth(startMonth);
  return { startDate, endDate: endOfMonth(addMonths(startDate, months - 1)) };
}

/** The date booking opens for the month starting on `monthStart`. */
export function monthlyOpeningDate(monthStart: string): string {
  return addDays(startOfMonth(monthStart), -MONTHLY_OPENS_DAYS_BEFORE);
}

export type MonthlyWindow = {
  /** First day of the next rental month (always the 1st of next month). */
  startDate: string;
  /** When booking for that month opens. */
  opensOn: string;
  /** True from `opensOn` until the month begins. */
  isOpen: boolean;
};

/** The upcoming rental month as seen on `today` (Asia/Kolkata), and whether it can be booked yet. */
export function upcomingMonthlyWindow(today: string): MonthlyWindow {
  const startDate = addMonths(startOfMonth(today), 1);
  const opensOn = monthlyOpeningDate(startDate);
  return { startDate, opensOn, isOpen: today >= opensOn && today < startDate };
}

/**
 * Why a rental starting on `startDate` can't be booked on `today`, or null when it can.
 * Only the upcoming month is bookable, and only from its opening date.
 */
export function monthlyStartError(startDate: string, today: string): string | null {
  const window = upcomingMonthlyWindow(today);
  if (startDate !== startOfMonth(startDate)) return "Monthly rentals start on the 1st of a month.";
  if (startDate <= today) return "That month has already started. Monthly rentals can only be booked before the month begins.";
  if (startDate !== window.startDate) return "Monthly rentals can only be booked for the upcoming month.";
  if (!window.isOpen) return `Monthly booking for ${formatMonth(window.startDate)} opens on ${formatDate(window.opensOn, "long")}.`;
  return null;
}

/** A monthly rental's playing days: Monday–Saturday. */
export function isRentalDay(iso: string): boolean {
  return dayOfWeek(iso) !== 0;
}

/** The dates a rental occupies (Monday–Saturday between the two dates, inclusive). */
export function rentalDays(startDate: string, endDate: string): string[] {
  return dateRange(startDate, endDate).filter(isRentalDay);
}

/** True when the date range contains at least one rental day (i.e. isn't only Sundays). */
export function rangeHasRentalDay(startDate: string, endDate: string): boolean {
  return rentalDays(startDate, endDate).length > 0;
}

export type MonthlyRates = Partial<Record<MonthlyPriceKey, number | null>>;

/** The rate-card price of a plan in paise, or null when the court doesn't offer it. */
export function monthlyPlanPrice(court: MonthlyRates, months: number): number | null {
  const plan = MONTHLY_PLANS.find((p) => p.months === months);
  if (!plan) return null;
  const price = court[plan.key];
  return typeof price === "number" && price > 0 ? price : null;
}
