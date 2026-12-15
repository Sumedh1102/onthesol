/**
 * Promotional offers: percentage discounts on hourly slot bookings, managed in /admin/offers.
 * Pure and shared: the booking service uses these functions to decide the discount it charges,
 * and the booking UI uses the very same ones to preview it (the server never trusts the
 * browser's numbers).
 *
 * Rules
 * - An offer applies to a booking whose booking date (the day played, Asia/Kolkata) lies
 *   between `validFrom` and `validUntil`, both inclusive — not the day the customer books.
 * - Only active, non-archived offers apply, and only to the courts in their scope (every court,
 *   one sport's courts, or one court).
 * - Discounts never stack: when several offers apply, the single highest discount wins.
 * - The discount is a percentage of the booking's base amount, rounded to the nearest paisa,
 *   and never brings the amount below ₹1 (the smallest online payment).
 * - Offers apply to hourly slot bookings of at least `MIN_OFFER_SLOTS` (2) consecutive slots
 *   booked together; a single 1-hour slot is never discounted. Monthly and long-term plans are
 *   package prices and are not discounted.
 *
 * Percentages are stored in basis points (hundredths of a percent): 2000 = 20%, 1250 = 12.5%.
 */

export const OFFER_SCOPES = ["ALL", "SPORT", "COURT"] as const;
export type OfferScopeValue = (typeof OFFER_SCOPES)[number];

/** Highest discount an offer may give (90%). */
export const MAX_DISCOUNT_BPS = 9000;
/** Smallest amount Razorpay can charge (₹1 in paise). */
export const MIN_PAYABLE = 100;
/** Fewest slots (hours) a booking needs for an offer to apply: 1-hour bookings get no offer. */
export const MIN_OFFER_SLOTS = 2;
/** Quick picks in the admin form; any other percentage can be typed in. */
export const PRESET_PERCENTAGES = [5, 10, 15, 20, 25] as const;

export type OfferRule = {
  id: string;
  name: string;
  discountBps: number;
  validFrom: string;
  validUntil: string;
  scope: OfferScopeValue;
  sportId: string | null;
  courtId: string | null;
  isActive: boolean;
  archivedAt?: Date | string | null;
};

export type OfferStatus = "ACTIVE" | "SCHEDULED" | "EXPIRED" | "INACTIVE" | "ARCHIVED";

export const OFFER_STATUS_LABELS: Record<OfferStatus, string> = {
  ACTIVE: "Active",
  SCHEDULED: "Scheduled",
  EXPIRED: "Expired",
  INACTIVE: "Inactive",
  ARCHIVED: "Archived",
};

/**
 * Where an offer stands on `today` (YYYY-MM-DD, Asia/Kolkata): archived and inactive first, then
 * by its dates — expired after its last day, scheduled before its first, otherwise active.
 */
export function offerStatus(offer: Pick<OfferRule, "isActive" | "validFrom" | "validUntil" | "archivedAt">, today: string): OfferStatus {
  if (offer.archivedAt) return "ARCHIVED";
  if (!offer.isActive) return "INACTIVE";
  if (offer.validUntil < today) return "EXPIRED";
  if (offer.validFrom > today) return "SCHEDULED";
  return "ACTIVE";
}

export type OfferTarget = { date: string; sportId: string; courtId: string };

/** True when the offer gives its discount to a booking of this court on this date. */
export function offerApplies(offer: OfferRule, target: OfferTarget): boolean {
  if (offer.archivedAt || !offer.isActive) return false;
  if (!(offer.discountBps >= 1 && offer.discountBps <= MAX_DISCOUNT_BPS)) return false;
  if (target.date < offer.validFrom || target.date > offer.validUntil) return false;
  if (offer.scope === "SPORT") return offer.sportId === target.sportId;
  if (offer.scope === "COURT") return offer.courtId === target.courtId;
  return true;
}

/**
 * The one offer a booking gets: the highest discount among those that apply (ties: the
 * narrowest scope, then the name, then the id — so the choice is always the same).
 */
export function bestOffer<T extends OfferRule>(offers: readonly T[], target: OfferTarget): T | null {
  const rank = { COURT: 0, SPORT: 1, ALL: 2 } as const;
  const eligible = offers.filter((o) => offerApplies(o, target));
  eligible.sort((a, b) => b.discountBps - a.discountBps || rank[a.scope] - rank[b.scope] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return eligible[0] ?? null;
}

/** The offer a booking of `slots` slots gets: none below `MIN_OFFER_SLOTS`. */
export function offerForSlots<T>(offer: T | null, slots: number): T | null {
  return slots >= MIN_OFFER_SLOTS ? offer : null;
}

/** Discount (paise) of `bps` on `subtotal`, rounded to the nearest paisa, leaving at least ₹1 to pay. */
export function discountAmount(subtotal: number, bps: number): number {
  if (subtotal <= MIN_PAYABLE || bps <= 0) return 0;
  const raw = Math.round((subtotal * Math.min(bps, MAX_DISCOUNT_BPS)) / 10_000);
  return Math.max(0, Math.min(raw, subtotal - MIN_PAYABLE));
}

export type PriceQuote = {
  /** Base amount: the court's price for the slots. */
  subtotal: number;
  discount: number;
  /** Final payable amount: subtotal − discount. */
  total: number;
  offer: { id: string; name: string; discountBps: number } | null;
};

/** The full price breakdown of a booking with the offer it gets (if any). */
export function quotePrice(subtotal: number, offer: Pick<OfferRule, "id" | "name" | "discountBps"> | null): PriceQuote {
  const discount = offer ? discountAmount(subtotal, offer.discountBps) : 0;
  return {
    subtotal,
    discount,
    total: subtotal - discount,
    offer: offer && discount > 0 ? { id: offer.id, name: offer.name, discountBps: offer.discountBps } : null,
  };
}

/** "20%", "12.5%", "7.25%" (deterministic, no Intl). */
export function formatPercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return `${whole}%`;
  return `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}%`;
}

/**
 * Parses an admin-entered percentage ("20", "12.5", "7.25%") into basis points. Returns null
 * unless it is a number with at most two decimals, above 0 and at most 90.
 */
export function parsePercent(input: string): number | null {
  const v = input.trim().replace(/%$/, "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v)) return null;
  const [whole, frac = ""] = v.split(".");
  const bps = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return bps >= 1 && bps <= MAX_DISCOUNT_BPS ? bps : null;
}

/** "All sports" / "Badminton" / "Badminton Court 1". */
export function scopeLabel(offer: Pick<OfferRule, "scope">, names: { sport?: string | null; court?: string | null }): string {
  if (offer.scope === "SPORT") return names.sport ? `${names.sport} (all courts)` : "One sport";
  if (offer.scope === "COURT") return names.court ?? "One court";
  return "All sports";
}
