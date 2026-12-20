import { formatMoney } from "@/lib/format";

/**
 * Promotional offers on hourly slot bookings, managed in /admin/offers. Pure and shared: the
 * booking service uses these functions to decide the discount it charges, and the booking UI
 * uses the very same ones to preview it (the server never trusts the browser's numbers).
 *
 * Rules
 * - Two kinds: a percentage (stored in basis points, 2000 = 20%) or a fixed amount (paise,
 *   given once per booking, not per hour).
 * - The first hour is never discounted: either kind applies only to the part of the price after
 *   the first hour (Badminton Court 1: ₹500 + ₹400 + ₹450 + …; 50% off 3 hours = ₹500 + ₹200 +
 *   ₹225 = ₹925; ₹100 off 3 hours = ₹1,250). A discount never exceeds that part, and the amount
 *   payable never drops below ₹1 (the smallest online payment).
 * - Offers apply to hourly bookings of at least `MIN_OFFER_SLOTS` (2) consecutive slots booked
 *   together; a single 1-hour slot is never discounted. Monthly and long-term plans are package
 *   prices and are not discounted.
 * - An offer applies to a booking whose booking date (the day played, Asia/Kolkata) lies
 *   between `validFrom` and `validUntil`, both inclusive — not the day the customer books.
 * - Only active, non-archived offers apply, and only to the courts in their scope (every court,
 *   one sport's courts, or one court).
 * - Discounts never stack: when several offers apply, the one giving the biggest actual saving
 *   on that booking wins (a ₹500 fixed offer beats 50% on 2 hours, 50% beats ₹500 on 4 hours).
 */

export const OFFER_SCOPES = ["ALL", "SPORT", "COURT"] as const;
export type OfferScopeValue = (typeof OFFER_SCOPES)[number];
export const DISCOUNT_TYPES = ["PERCENT", "FIXED"] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

/** Highest percentage an offer may give (90%). */
export const MAX_DISCOUNT_BPS = 9000;
/** Smallest fixed discount (₹1) and the largest (₹50,000), in paise. */
export const MIN_AMOUNT_OFF = 100;
export const MAX_AMOUNT_OFF = 5_000_000;
/** Smallest amount Razorpay can charge (₹1 in paise). */
export const MIN_PAYABLE = 100;
/** Fewest slots (hours) a booking needs for an offer to apply: 1-hour bookings get no offer. */
export const MIN_OFFER_SLOTS = 2;
/** Quick picks in the admin form; any other value can be typed in. */
export const PRESET_PERCENTAGES = [10, 20, 30, 50] as const;
export const PRESET_AMOUNTS = [100, 200, 300, 500] as const;

/** What an offer gives: a percentage (bps) or a fixed amount (paise). The other value is null. */
export type OfferTerms = {
  discountType: DiscountType;
  discountBps: number | null;
  amountOff: number | null;
};

export type OfferRule = OfferTerms & {
  id: string;
  name: string;
  validFrom: string;
  validUntil: string;
  scope: OfferScopeValue;
  sportId: string | null;
  courtId: string | null;
  isActive: boolean;
  archivedAt?: Date | string | null;
};

/** The part of an offer a booking (and the booking page) needs to price it. */
export type OfferSummary = OfferTerms & { id: string; name: string };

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

/** True when the offer's value is usable: a percentage of 0.01–90%, or ₹1–₹50,000 off. */
export function validTerms(t: OfferTerms): boolean {
  if (t.discountType === "FIXED") return Number.isInteger(t.amountOff) && t.amountOff! >= MIN_AMOUNT_OFF && t.amountOff! <= MAX_AMOUNT_OFF;
  return Number.isInteger(t.discountBps) && t.discountBps! >= 1 && t.discountBps! <= MAX_DISCOUNT_BPS;
}

export type OfferTarget = { date: string; sportId: string; courtId: string };

/** True when the offer gives its discount to a booking of this court on this date. */
export function offerApplies(offer: OfferRule, target: OfferTarget): boolean {
  if (offer.archivedAt || !offer.isActive) return false;
  if (!validTerms(offer)) return false;
  if (target.date < offer.validFrom || target.date > offer.validUntil) return false;
  if (offer.scope === "SPORT") return offer.sportId === target.sportId;
  if (offer.scope === "COURT") return offer.courtId === target.courtId;
  return true;
}

/** Offers that apply to this court on this date, narrowest scope first (the tie-break order). */
export function applicableOffers<T extends OfferRule>(offers: readonly T[], target: OfferTarget): T[] {
  const rank = { COURT: 0, SPORT: 1, ALL: 2 } as const;
  return offers.filter((o) => offerApplies(o, target)).sort((a, b) => rank[a.scope] - rank[b.scope] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** The part of a booking's price an offer can discount: everything after the first hour. */
export function eligibleAmount(subtotal: number, firstHourPrice: number): number {
  return Math.max(0, subtotal - firstHourPrice);
}

/**
 * The discount (paise) an offer gives on a booking of `subtotal` whose first hour costs
 * `firstHourPrice`: a percentage of the hours after the first (rounded to the nearest paisa) or
 * the fixed amount, never more than those hours cost and always leaving at least ₹1 to pay.
 */
export function offerDiscount(terms: OfferTerms, subtotal: number, firstHourPrice: number): number {
  if (!validTerms(terms)) return 0;
  const eligible = eligibleAmount(subtotal, firstHourPrice);
  if (eligible <= 0 || subtotal <= MIN_PAYABLE) return 0;
  const raw = terms.discountType === "FIXED" ? terms.amountOff! : Math.round((eligible * terms.discountBps!) / 10_000);
  return Math.max(0, Math.min(raw, eligible, subtotal - MIN_PAYABLE));
}

/** The offer a booking of `slots` slots gets: none below `MIN_OFFER_SLOTS`. */
export function offerForSlots<T>(offer: T | null, slots: number): T | null {
  return slots >= MIN_OFFER_SLOTS ? offer : null;
}

export type PriceQuote = {
  /** Base amount: the court's price for the slots. */
  subtotal: number;
  /** Discount amount (paise). */
  discount: number;
  /** Final payable amount: subtotal − discount. */
  total: number;
  /** The offer applied (a snapshot of its terms), or null. */
  offer: OfferSummary | null;
};

function summary(o: OfferSummary): OfferSummary {
  return { id: o.id, name: o.name, discountType: o.discountType, discountBps: o.discountType === "PERCENT" ? o.discountBps : null, amountOff: o.discountType === "FIXED" ? o.amountOff : null };
}

/**
 * The full price breakdown of an hourly booking: of the offers that apply (`candidates`, e.g.
 * from `applicableOffers`), the one with the biggest actual discount on this booking — none for
 * fewer than `MIN_OFFER_SLOTS` slots. Ties keep the candidates' order (narrowest scope first).
 */
export function quoteBooking(input: { subtotal: number; firstHourPrice: number; slots: number }, candidates: readonly OfferSummary[]): PriceQuote {
  const { subtotal, firstHourPrice, slots } = input;
  let best: { offer: OfferSummary; discount: number } | null = null;
  if (slots >= MIN_OFFER_SLOTS) {
    for (const o of candidates) {
      const d = offerDiscount(o, subtotal, firstHourPrice);
      if (d > 0 && (!best || d > best.discount)) best = { offer: o, discount: d };
    }
  }
  return best ? { subtotal, discount: best.discount, total: subtotal - best.discount, offer: summary(best.offer) } : { subtotal, discount: 0, total: subtotal, offer: null };
}

/** A price with no offer (monthly plans). */
export function undiscounted(subtotal: number): PriceQuote {
  return { subtotal, discount: 0, total: subtotal, offer: null };
}

/** "50% OFF" / "₹100 OFF" — the offer's value as customers see it. */
export function offerValueLabel(t: Partial<OfferTerms> & { discountType?: DiscountType | null }, money: (paise: number) => string = formatMoney): string {
  if (t.discountType === "FIXED" && t.amountOff) return `${money(t.amountOff)} OFF`;
  if (t.discountBps) return `${formatPercent(t.discountBps)} OFF`;
  return "Discount";
}

/**
 * "Summer Special (50% OFF)" — a booking's stored offer snapshot as one label (older bookings
 * have a percentage snapshot without a type; "Discount" when there is no offer name).
 */
export function offerSnapshotLabel(
  b: { offerName?: string | null; offerDiscountType?: DiscountType | null; offerDiscountBps?: number | null; offerAmountOff?: number | null },
  money?: (paise: number) => string,
): string {
  if (!b.offerName) return "Discount";
  const type = b.offerDiscountType ?? (b.offerDiscountBps ? "PERCENT" : null);
  if (!type) return b.offerName;
  return `${b.offerName} (${offerValueLabel({ discountType: type, discountBps: b.offerDiscountBps ?? null, amountOff: b.offerAmountOff ?? null }, money)})`;
}

/** "From the 2nd hour" — the condition every offer shares, for customer-facing copy. */
export const OFFER_CONDITION = "on the 2nd hour onwards · bookings of 2+ hours";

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

/**
 * Parses an admin-entered fixed discount in rupees ("100", "₹250", "99.50") into paise. Returns
 * null unless it is a number with at most two decimals from ₹1 to ₹50,000.
 */
export function parseRupees(input: string): number | null {
  const v = input.trim().replace(/^₹/, "").replace(/,/g, "").trim();
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(v)) return null;
  const [whole, frac = ""] = v.split(".");
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return paise >= MIN_AMOUNT_OFF && paise <= MAX_AMOUNT_OFF ? paise : null;
}

/** "All sports" / "Badminton" / "Badminton Court 1". */
export function scopeLabel(offer: Pick<OfferRule, "scope">, names: { sport?: string | null; court?: string | null }): string {
  if (offer.scope === "SPORT") return names.sport ? `${names.sport} (all courts)` : "One sport";
  if (offer.scope === "COURT") return names.court ?? "One court";
  return "All sports";
}
