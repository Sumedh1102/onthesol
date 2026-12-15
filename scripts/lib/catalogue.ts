/**
 * The facility's sports and courts, with the published rental prices of On The Sol Sports
 * Academy's rate card ("Court Rental Detail Sheet"). Used by the production first-run setup,
 * the catalogue upgrade and the demo seed. Prices and descriptions can be changed later from
 * /admin/courts; slugs are stable identifiers (keep them).
 *
 * Rate card (₹)                         1 Month  3 Months  6 Months  12 Months  1 Hour  2 Hours
 *   Badminton Court 1 – Green Mat 5 mm     7,000    19,500    37,500     72,000     500      900
 *   Badminton Court 2 – Wooden 2.5 mm      6,000    16,500    31,500     60,000     400      700
 *   Pickleball (paddle included)           5,500    15,000    27,500     50,000     400      700
 *   Basketball                             7,000    19,500    37,500     72,000     700    1,300
 *   Table Tennis                           4,500    12,500    24,000     45,000     400      700
 * Monthly rentals are valid Monday to Saturday. Two-hour prices are package prices. No peak
 * surcharge. The rate card has one pickleball row; it applies to both pickleball courts.
 *
 * Longer hourly bookings (3, 4, … consecutive slots) use `longerPrices`: cumulative package
 * prices for 3 slots, 4 slots, … Badminton Court 1 (₹500 for 1 hour) is charged ₹450 per hour
 * for any booking of 2 hours or more: 2 h ₹900, 3 h ₹1,350, 4 h ₹1,800, 5 h ₹2,250, … (revision 5;
 * it replaced the earlier 3-slot package of ₹1,450). No longer packages are known for the other
 * courts, so none are invented: without one, a longer booking is charged the cheapest
 * combination of the court's configured packages (priceForSlots in src/lib/booking/engine.ts).
 * Add packages per court in /admin/courts.
 *
 * Pickleball Court 2 is COMING_SOON: listed on the website, not bookable (set it to Active in
 * /admin/courts when it opens).
 *
 * Table Tennis prices come from the academy's table tennis price list (1 hour, 2 hours and the
 * 1/3/6/12-month plans). That list doesn't state the number of tables, so the catalogue has one
 * bookable table; add more in /admin/courts (or here, with a new slug) when the academy confirms
 * how many there are.
 */
import { MAX_SLOTS } from "../../src/lib/booking/rules";
import type { courts, sports } from "../../src/server/db/schema";

const rupees = (n: number) => n * 100;

/**
 * Bump when the catalogue's prices or copy change: `ensureCatalogue` then applies the new
 * values to existing databases once (matched by slug), and later admin edits are kept.
 *   1 — original demo catalogue (hourly + peak rates)
 *   2 — On The Sol rate card: exact 1 h / 2 h prices, monthly plans, badminton surfaces
 *   3 — Table Tennis opens: sport copy and Table Tennis Table 1 (only these entries change)
 *   4 — longer-booking packages: Badminton Court 1, 3 slots = ₹1,450 (only `longerPrices` of the
 *       entries with `longerPricesRevision: 4` changes; their other prices are left alone)
 *   5 — Badminton Court 1: ₹450 per hour from 2 hours (3 h ₹1,350, 4 h ₹1,800, … up to 24 h;
 *       again only its `longerPrices` change)
 * Each entry's `revision` is the catalogue revision that last changed it; an upgrade applies only
 * the entries newer than the database's revision, so admin edits to other courts are kept.
 */
export const CATALOGUE_REVISION = 5;

/**
 * The revision that last changed an entry (entries without one date from revision 2), and for
 * courts the revision that last changed only their longer-booking packages.
 */
type Revised = { revision?: number; longerPricesRevision?: number };

export const SPORTS: (typeof sports.$inferInsert & Revised)[] = [
  {
    slug: "badminton",
    name: "Badminton",
    sortOrder: 1,
    tagline: "Court 1 – Green Mat (5 mm) · Court 2 – Wooden Finish (2.5 mm)",
    description: "Badminton court rental by the hour or on a monthly plan.",
  },
  {
    slug: "pickleball",
    name: "Pickleball",
    sortOrder: 2,
    tagline: "Paddle included. Ball needs to be purchased separately.",
    description: "Pickleball court rental by the hour or on a monthly plan.",
  },
  {
    slug: "basketball",
    name: "Basketball",
    sortOrder: 3,
    tagline: "Dedicated basketball court.",
    description: "Basketball court rental by the hour or on a monthly plan.",
  },
  {
    slug: "table-tennis",
    name: "Table Tennis",
    sortOrder: 4,
    tagline: "Table tennis by the hour or on a monthly plan.",
    description: "Table tennis rental by the hour or on a monthly plan.",
    revision: 3,
  },
];

type Rates = Pick<typeof courts.$inferInsert, "price1h" | "price2h" | "monthlyPrice1m" | "monthlyPrice3m" | "monthlyPrice6m" | "monthlyPrice12m">;

const rates = (hour1: number, hours2: number, m1: number, m3: number, m6: number, m12: number): Rates => ({
  price1h: rupees(hour1),
  price2h: rupees(hours2),
  monthlyPrice1m: rupees(m1),
  monthlyPrice3m: rupees(m3),
  monthlyPrice6m: rupees(m6),
  monthlyPrice12m: rupees(m12),
});

/** The rate card's rows. */
export const RATE_CARD = {
  badmintonCourt1: rates(500, 900, 7_000, 19_500, 37_500, 72_000),
  badmintonCourt2: rates(400, 700, 6_000, 16_500, 31_500, 60_000),
  pickleball: rates(400, 700, 5_500, 15_000, 27_500, 50_000),
  basketball: rates(700, 1_300, 7_000, 19_500, 37_500, 72_000),
  tableTennis: rates(400, 700, 4_500, 12_500, 24_000, 45_000),
} as const;

/** Cumulative prices for 3, 4, … `MAX_SLOTS` consecutive slots at one per-hour rate (₹). */
const perHourPackages = (ratePerHour: number) => Array.from({ length: MAX_SLOTS - 2 }, (_, i) => rupees(ratePerHour * (i + 3)));

/** Courts reference their sport by slug; setup resolves it to the sport id. */
export const COURTS: (Omit<typeof courts.$inferInsert, "sportId"> & { sport: string } & Revised)[] = [
  {
    sport: "badminton",
    slug: "badminton-court-1",
    name: "Badminton Court 1",
    sortOrder: 1,
    surface: "Green Mat (5 mm)",
    description: "Badminton court with a 5 mm green mat surface.",
    ...RATE_CARD.badmintonCourt1,
    // ₹500 for 1 hour; ₹450 per hour for 2 hours or more (2 h = price2h ₹900).
    longerPrices: perHourPackages(450),
    longerPricesRevision: 5,
  },
  {
    sport: "badminton",
    slug: "badminton-court-2",
    name: "Badminton Court 2",
    sortOrder: 2,
    surface: "Wooden Finish (2.5 mm)",
    description: "Badminton court with a 2.5 mm wooden finish.",
    ...RATE_CARD.badmintonCourt2,
  },
  {
    sport: "pickleball",
    slug: "pickleball-court-1",
    name: "Pickleball Court 1",
    sortOrder: 3,
    surface: null,
    description: "Pickleball court. Paddle included; the ball needs to be purchased separately.",
    ...RATE_CARD.pickleball,
  },
  {
    sport: "pickleball",
    slug: "pickleball-court-2",
    name: "Pickleball Court 2",
    sortOrder: 4,
    status: "COMING_SOON",
    surface: null,
    description: "Pickleball court. Paddle included; the ball needs to be purchased separately.",
    ...RATE_CARD.pickleball,
  },
  {
    sport: "basketball",
    slug: "basketball-court-1",
    name: "Basketball Court 1",
    sortOrder: 5,
    surface: null,
    description: "Dedicated basketball court for games and practice.",
    ...RATE_CARD.basketball,
  },
  {
    sport: "table-tennis",
    slug: "table-tennis-table-1",
    name: "Table Tennis Table 1",
    sortOrder: 6,
    surface: null,
    description: "Table tennis table, bookable by the hour or on a monthly plan.",
    ...RATE_CARD.tableTennis,
    revision: 3,
  },
];
