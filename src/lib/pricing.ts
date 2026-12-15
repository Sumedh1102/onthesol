/**
 * The public rate card, built from the courts' own prices so the website always shows what the
 * booking system charges. Pure and shared by the server (JSON-LD) and the client (pricing UI).
 *
 * Courts of a sport with identical prices and surface share one row — e.g. both pickleball
 * courts are one "Pickleball" row, as on the facility's rate card — while courts with their
 * own prices get their own row ("Badminton · Court 1 – Green Mat (5 mm)").
 */
import { priceForSlots, type CourtRates } from "@/lib/booking/engine";
import { MAX_SLOTS, SPORT_SLUGS } from "@/lib/booking/rules";
import type { CourtStatusValue } from "@/lib/court-status";
import { formatMoney } from "@/lib/format";

export const MONTHLY_TERMS = [
  { key: "monthlyPrice1m", months: 1, label: "1 Month" },
  { key: "monthlyPrice3m", months: 3, label: "3 Months" },
  { key: "monthlyPrice6m", months: 6, label: "6 Months" },
  { key: "monthlyPrice12m", months: 12, label: "12 Months" },
] as const;

export type MonthlyKey = (typeof MONTHLY_TERMS)[number]["key"];
export type MonthlyPrices = Record<MonthlyKey, number | null>;

export const HOURLY_TERMS = [
  { key: "price1h", minutes: 60, label: "1 Hour" },
  { key: "price2h", minutes: 120, label: "2 Hours" },
] as const;

export type RateCardCourt = {
  id: string;
  slug: string;
  name: string;
  surface: string | null;
  status: CourtStatusValue;
  sport: { slug: string; name: string };
  price1h: number;
  price2h: number;
  /** Package prices for 3, 4, … consecutive slots (may be empty). */
  longerPrices: number[];
  monthly: MonthlyPrices;
};

export type TariffRow = {
  /** Stable key: sport slug plus the first court's slug. */
  key: string;
  sportSlug: string;
  sportName: string;
  /** "Court 1" when a sport's courts are priced differently, else null (the row is the sport). */
  courtLabel: string | null;
  surface: string | null;
  courts: { id: string; slug: string; name: string; bookable: boolean; comingSoon: boolean }[];
  price1h: number;
  price2h: number;
  longerPrices: number[];
  monthly: MonthlyPrices;
};

/** "Badminton Court 1" → "Court 1" (drops the sport name the row already shows). */
export function shortCourtName(courtName: string, sportName: string): string {
  const trimmed = courtName.replace(new RegExp(`^${sportName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`, "i"), "").trim();
  return trimmed || courtName;
}

/** "Badminton Court 1 – Green Mat (5 mm)" style label for one court. */
export function courtDisplayName(court: { name: string; surface: string | null }): string {
  return court.surface ? `${court.name} – ${court.surface}` : court.name;
}

function signature(c: RateCardCourt) {
  return JSON.stringify([c.price1h, c.price2h, c.longerPrices, c.monthly.monthlyPrice1m, c.monthly.monthlyPrice3m, c.monthly.monthlyPrice6m, c.monthly.monthlyPrice12m, c.surface ?? ""]);
}

function sportRank(slug: string) {
  const i = (SPORT_SLUGS as readonly string[]).indexOf(slug);
  return i === -1 ? SPORT_SLUGS.length : i;
}

/** Rate-card rows for the courts shown on the website (inactive courts are left out). */
export function tariffRows(courts: RateCardCourt[]): TariffRow[] {
  const visible = courts.filter((c) => c.status !== "INACTIVE");
  const sports = [...new Set(visible.map((c) => c.sport.slug))].sort((a, b) => sportRank(a) - sportRank(b));
  const rows: TariffRow[] = [];
  for (const sportSlug of sports) {
    const list = visible.filter((c) => c.sport.slug === sportSlug);
    const groups = new Map<string, RateCardCourt[]>();
    for (const c of list) groups.set(signature(c), [...(groups.get(signature(c)) ?? []), c]);
    const split = groups.size > 1;
    for (const group of groups.values()) {
      const first = group[0]!;
      rows.push({
        key: `${sportSlug}:${first.slug}`,
        sportSlug,
        sportName: first.sport.name,
        courtLabel: split ? group.map((c) => shortCourtName(c.name, c.sport.name)).join(" & ") : null,
        surface: first.surface,
        courts: group.map((c) => ({ id: c.id, slug: c.slug, name: c.name, bookable: c.status === "ACTIVE", comingSoon: c.status === "COMING_SOON" })),
        price1h: first.price1h,
        price2h: first.price2h,
        longerPrices: [...first.longerPrices],
        monthly: { ...first.monthly },
      });
    }
  }
  return rows;
}

/** Lowest one-hour price per sport, for "from ₹… / hour" labels. */
export function lowestHourlyBySport(courts: Pick<RateCardCourt, "status" | "sport" | "price1h">[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of courts) {
    if (c.status !== "ACTIVE" && c.status !== "MAINTENANCE") continue;
    out[c.sport.slug] = Math.min(out[c.sport.slug] ?? Number.POSITIVE_INFINITY, c.price1h);
  }
  return out;
}

/** True when at least one monthly plan price is set on the row. */
export function hasMonthlyPlans(row: Pick<TariffRow, "monthly">): boolean {
  return MONTHLY_TERMS.some((t) => row.monthly[t.key] !== null);
}

export type MonthlySavings = Record<MonthlyKey, number | null>;

/**
 * What each monthly plan saves against paying the 1-month price every month, in paise:
 * `1-month price × months − plan price`. The 1-month plan is the baseline, so it never has a
 * saving; a plan whose price is missing, or that isn't cheaper than the baseline, is null (no
 * saving is shown rather than a misleading one). Derived from the court's own prices, so it
 * follows any change made in the admin.
 */
export function monthlySavings(monthly: MonthlyPrices): MonthlySavings {
  const baseline = monthly.monthlyPrice1m;
  const out: MonthlySavings = { monthlyPrice1m: null, monthlyPrice3m: null, monthlyPrice6m: null, monthlyPrice12m: null };
  if (baseline === null || baseline <= 0) return out;
  for (const term of MONTHLY_TERMS) {
    if (term.months === 1) continue;
    const planPrice = monthly[term.key];
    if (planPrice === null || planPrice <= 0) continue;
    const saving = baseline * term.months - planPrice;
    out[term.key] = saving > 0 ? saving : null;
  }
  return out;
}

/**
 * The per-hour rate (paise) of a court whose bookings of 2 hours or more all cost the same
 * hourly rate — e.g. ₹900 for 2 hours, ₹1,350 for 3, ₹1,800 for 4, … = ₹450/hour (each hour
 * after the second adds half the 2-hour price, the default when no longer packages are set) —
 * or null when they don't (configured packages are then listed one by one).
 */
export function multiHourRate(court: CourtRates): number | null {
  if (court.price2h % 2 !== 0) return null;
  const rate = court.price2h / 2;
  for (let n = 3; n <= MAX_SLOTS; n++) if (priceForSlots(court, n) !== rate * n) return null;
  return rate;
}

/**
 * "₹500/hour" (1 hour) or "₹450/hour × 3 hours" — the rate a booking of `slots` hours is charged
 * at, from its base amount; "Package price for 3 hours" when that isn't a whole per-hour rate.
 */
export function hourlyPricingLabel(subtotal: number, slots: number): string {
  if (!Number.isInteger(slots) || slots < 1) return "";
  if (subtotal % slots !== 0) return `Package price for ${slots} hours`;
  const rate = formatMoney(subtotal / slots);
  return slots === 1 ? `${rate}/hour` : `${rate}/hour × ${slots} hours`;
}
