/**
 * Pure booking engine: slot states and prices for one date. Shared by the server
 * (authoritative checks and the amount charged) and the client (instant feedback).
 *
 * Prices come from the court's rate card as cumulative package prices by number of slots:
 * `price1h` (1 slot), `price2h` (2 slots, a package price — not twice the hourly price) and
 * `longerPrices` (3, 4, … slots), all configurable in /admin/courts. A booking of N slots costs
 * the configured price for N slots; when none is configured for N, each hour beyond the
 * configured packages adds half the court's own 2-slot price (₹500 / ₹900 → 3 h ₹1,350,
 * 4 h ₹1,800, 5 h ₹2,250), or the cheapest combination of packages if that is lower. Prices are the same at every
 * time of day; there is no peak surcharge. Offer discounts are applied on top (src/lib/offers.ts).
 */
import type { CourtStatusValue } from "@/lib/court-status";
import { rangesOverlap } from "@/lib/time";
import { DEFAULT_BOOKING_HOURS, MAX_SLOTS, slotsOf, startTimes, type BookingHours, type Duration } from "./rules";

export type SlotState =
  /** Free to book. */
  | "AVAILABLE"
  /** Paid / confirmed by another customer. */
  | "BOOKED"
  /** Someone is paying for it right now; frees up if their payment window runs out. */
  | "HELD"
  | "MAINTENANCE"
  /** Closed by the facility for this slot. */
  | "BLOCKED"
  /** Already started. */
  | "PAST";

/**
 * A court's hourly rate card (minor units): cumulative prices for 1 and 2 slots, and optionally
 * for 3, 4, … slots (`longerPrices[0]` = 3 slots).
 */
export type CourtRates = { price1h: number; price2h: number; longerPrices?: readonly number[] | null };

export type CourtForAvailability = CourtRates & {
  id: string;
  slug: string;
  name: string;
  sportSlug: string;
  status: CourtStatusValue;
};

export type OccupiedRange = { courtId: string; startMinute: number; endMinute: number; held: boolean };
export type BlockRange = {
  courtId: string;
  type: "MAINTENANCE" | "BLOCKED";
  startMinute: number | null;
  endMinute: number | null;
  reason?: string | null;
};

export type Slot = {
  startMinute: number;
  endMinute: number;
  state: SlotState;
  price: number;
  label?: string;
};

export type CourtAvailability = {
  courtId: string;
  courtSlug: string;
  courtName: string;
  sportSlug: string;
  courtStatus: CourtForAvailability["status"];
  slots: Slot[];
  availableCount: number;
};

export type AvailabilityInput = {
  date: string;
  duration: Duration;
  hours?: BookingHours;
  courts: CourtForAvailability[];
  bookings: OccupiedRange[];
  blocks: BlockRange[];
  /**
   * Minutes since midnight "now" when `date` is today; `Infinity` for past dates;
   * `null` for future dates.
   */
  nowMinute: number | null;
};

/** The configured package prices: index 0 = 1 slot, 1 = 2 slots, 2 = 3 slots, … */
export function rateTiers(court: CourtRates): number[] {
  return [court.price1h, court.price2h, ...(court.longerPrices ?? [])];
}

/** True when the rate card has its own price for exactly this many slots. */
export function hasConfiguredPrice(court: CourtRates, slots: number): boolean {
  return Number.isInteger(slots) && slots >= 1 && slots <= rateTiers(court).length;
}

/** What each hour after the second adds when no package is configured: half the 2-slot price. */
export function extraHourPrice(court: CourtRates): number {
  return Math.round(court.price2h / 2);
}

/**
 * Price (minor units) of `slots` consecutive one-hour slots on a court: the rate card's own
 * cumulative price for that many slots when it has one (1 slot ₹500, 2 slots ₹900 — never added
 * together), otherwise the price for one slot fewer plus `extraHourPrice` (half the court's own
 * 2-slot price), or the cheapest combination of configured packages when that is lower. This is the only price calculation; the server charges exactly this
 * (minus an offer discount) and the UI shows the same number.
 */
export function priceForSlots(court: CourtRates, slots: number): number {
  if (!Number.isInteger(slots) || slots < 1 || slots > MAX_SLOTS) throw new RangeError(`Invalid number of slots: ${slots}`);
  const tiers = rateTiers(court);
  const best: number[] = [0];
  for (let n = 1; n <= slots; n++) {
    if (n <= tiers.length) {
      best[n] = tiers[n - 1]!;
      continue;
    }
    let min = best[n - 1]! + extraHourPrice(court);
    for (let k = 1; k <= tiers.length && k < n; k++) min = Math.min(min, tiers[k - 1]! + best[n - k]!);
    best[n] = min;
  }
  return best[slots]!;
}

/** Price of a booking of `duration` minutes (a whole number of one-hour slots). */
export function priceForDuration(court: CourtRates, duration: Duration): number {
  return priceForSlots(court, slotsOf(duration));
}

/** How much a two-hour booking saves compared with two separate one-hour bookings (0 if none). */
export function twoHourSaving(court: CourtRates): number {
  return Math.max(0, court.price1h * 2 - court.price2h);
}

/** The state of one slot on one court, in priority order. */
function slotState(
  court: CourtForAvailability,
  start: number,
  end: number,
  bookings: OccupiedRange[],
  blocks: BlockRange[],
  nowMinute: number | null,
): { state: SlotState; label?: string } {
  if (court.status === "MAINTENANCE") return { state: "MAINTENANCE", label: "Maintenance" };
  if (nowMinute !== null && start <= nowMinute) return { state: "PAST", label: "Started" };

  const block = blocks.find((b) => b.startMinute === null || b.endMinute === null || rangesOverlap(start, end, b.startMinute, b.endMinute));
  if (block?.type === "MAINTENANCE") return { state: "MAINTENANCE", label: block.reason || "Maintenance" };
  if (block) return { state: "BLOCKED", label: block.reason || "Unavailable" };

  const overlapping = bookings.filter((b) => rangesOverlap(start, end, b.startMinute, b.endMinute));
  if (overlapping.some((b) => !b.held)) return { state: "BOOKED", label: "Booked" };
  if (overlapping.length) return { state: "HELD", label: "On hold" };
  return { state: "AVAILABLE" };
}

export function computeAvailability(input: AvailabilityInput) {
  const hours = input.hours ?? DEFAULT_BOOKING_HOURS;
  const times = startTimes(input.duration, hours).map((s) => ({ startMinute: s, endMinute: s + input.duration }));
  const courts = input.courts
    // Inactive courts are hidden and "coming soon" courts can't be booked yet: neither has slots.
    .filter((c) => c.status === "ACTIVE" || c.status === "MAINTENANCE")
    .map<CourtAvailability>((court) => {
      const bookings = input.bookings.filter((b) => b.courtId === court.id);
      const blocks = input.blocks.filter((b) => b.courtId === court.id);
      const price = priceForDuration(court, input.duration);
      const slots = times.map<Slot>(({ startMinute, endMinute }) => ({
        startMinute,
        endMinute,
        price,
        ...slotState(court, startMinute, endMinute, bookings, blocks, input.nowMinute),
      }));
      return {
        courtId: court.id,
        courtSlug: court.slug,
        courtName: court.name,
        sportSlug: court.sportSlug,
        courtStatus: court.status,
        slots,
        availableCount: slots.filter((s) => s.state === "AVAILABLE").length,
      };
    });
  return { date: input.date, duration: input.duration, hours, times, courts };
}

export type AvailabilityResult = ReturnType<typeof computeAvailability>;

/** Statuses that occupy a slot (unpaid holds only until they expire). */
export const ACTIVE_BOOKING_STATUSES = ["PENDING", "PAYMENT_INITIATED", "PAID", "CONFIRMED"] as const;
