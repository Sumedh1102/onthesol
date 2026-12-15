import { describe, expect, it } from "vitest";
import { CATALOGUE_REVISION, COURTS, RATE_CARD, SPORTS } from "../../scripts/lib/catalogue";
import { courtDisplayName, hasMonthlyPlans, hourlyPricingLabel, lowestHourlyBySport, MONTHLY_TERMS, monthlySavings, multiHourRate, shortCourtName, tariffRows, type RateCardCourt } from "./pricing";

const rupees = (paise: number | null) => (paise === null ? null : paise / 100);

/** The catalogue courts as the website receives them. */
const catalogue: RateCardCourt[] = COURTS.map((c) => ({
  id: c.slug,
  slug: c.slug,
  name: c.name,
  surface: c.surface ?? null,
  status: "ACTIVE",
  sport: { slug: c.sport, name: SPORTS.find((s) => s.slug === c.sport)!.name },
  price1h: c.price1h,
  price2h: c.price2h,
  longerPrices: c.longerPrices ?? [],
  monthly: {
    monthlyPrice1m: c.monthlyPrice1m ?? null,
    monthlyPrice3m: c.monthlyPrice3m ?? null,
    monthlyPrice6m: c.monthlyPrice6m ?? null,
    monthlyPrice12m: c.monthlyPrice12m ?? null,
  },
}));

describe("catalogue — the published rate card", () => {
  it("is a newer revision than the original demo catalogue", () => {
    expect(CATALOGUE_REVISION).toBeGreaterThanOrEqual(3);
  });

  it("dates every entry to a revision no newer than the catalogue's", () => {
    for (const e of [...SPORTS, ...COURTS]) expect(e.revision ?? 2).toBeLessThanOrEqual(CATALOGUE_REVISION);
    // Table Tennis opened in revision 3; the rate-card entries are unchanged since revision 2.
    expect(SPORTS.find((s) => s.slug === "table-tennis")!.revision).toBe(3);
    expect(COURTS.filter((c) => c.revision === 3).map((c) => c.slug)).toEqual(["table-tennis-table-1"]);
  });

  it("keeps the stable court slugs: 2 badminton, 2 pickleball, 1 basketball, 1 table tennis", () => {
    expect(COURTS.map((c) => [c.sport, c.slug])).toEqual([
      ["badminton", "badminton-court-1"],
      ["badminton", "badminton-court-2"],
      ["pickleball", "pickleball-court-1"],
      ["pickleball", "pickleball-court-2"],
      ["basketball", "basketball-court-1"],
      ["table-tennis", "table-tennis-table-1"],
    ]);
  });

  it("maps badminton Court 1 to the green mat and Court 2 to the wooden finish", () => {
    const [c1, c2] = COURTS;
    expect(c1).toMatchObject({ slug: "badminton-court-1", surface: "Green Mat (5 mm)" });
    expect(c2).toMatchObject({ slug: "badminton-court-2", surface: "Wooden Finish (2.5 mm)" });
  });

  const table: [string, (number | null)[]][] = [
    // slug: 1 month, 3 months, 6 months, 12 months, 1 hour, 2 hours (₹)
    ["badminton-court-1", [7_000, 19_500, 37_500, 72_000, 500, 900]],
    ["badminton-court-2", [6_000, 16_500, 31_500, 60_000, 400, 700]],
    ["pickleball-court-1", [5_500, 15_000, 27_500, 50_000, 400, 700]],
    ["pickleball-court-2", [5_500, 15_000, 27_500, 50_000, 400, 700]],
    ["basketball-court-1", [7_000, 19_500, 37_500, 72_000, 700, 1_300]],
    ["table-tennis-table-1", [4_500, 12_500, 24_000, 45_000, 400, 700]],
  ];
  for (const [slug, prices] of table) {
    it(`${slug} has the exact published monthly and hourly prices`, () => {
      const c = COURTS.find((x) => x.slug === slug)!;
      expect([c.monthlyPrice1m, c.monthlyPrice3m, c.monthlyPrice6m, c.monthlyPrice12m, c.price1h, c.price2h].map((p) => rupees(p ?? null))).toEqual(prices);
    });
  }

  it("stores every amount as whole paise", () => {
    for (const card of Object.values(RATE_CARD)) for (const v of Object.values(card)) expect(Number.isInteger(v)).toBe(true);
  });

  it("states the pickleball paddle/ball note", () => {
    expect(SPORTS.find((s) => s.slug === "pickleball")!.tagline).toBe("Paddle included. Ball needs to be purchased separately.");
  });
});

describe("tariffRows", () => {
  const rows = tariffRows(catalogue);

  it("produces the rate card's five rows, in sport order", () => {
    expect(rows.map((r) => [r.sportName, r.courtLabel, r.surface])).toEqual([
      ["Badminton", "Court 1", "Green Mat (5 mm)"],
      ["Badminton", "Court 2", "Wooden Finish (2.5 mm)"],
      ["Pickleball", null, null],
      ["Basketball", null, null],
      ["Table Tennis", null, null],
    ]);
  });

  it("groups both pickleball courts under one published tariff", () => {
    const pickleball = rows.find((r) => r.sportSlug === "pickleball")!;
    expect(pickleball.courts.map((c) => c.slug)).toEqual(["pickleball-court-1", "pickleball-court-2"]);
    expect([pickleball.price1h, pickleball.price2h]).toEqual([40_000, 70_000]);
    expect(MONTHLY_TERMS.map((t) => rupees(pickleball.monthly[t.key]))).toEqual([5_500, 15_000, 27_500, 50_000]);
  });

  it("splits a sport's row when an admin prices one court differently", () => {
    const edited = catalogue.map((c) => (c.slug === "pickleball-court-2" ? { ...c, price1h: 45_000 } : c));
    const pickle = tariffRows(edited).filter((r) => r.sportSlug === "pickleball");
    expect(pickle.map((r) => [r.courtLabel, r.price1h])).toEqual([
      ["Court 1", 40_000],
      ["Court 2", 45_000],
    ]);
  });

  it("leaves out inactive courts and marks maintenance courts as not bookable", () => {
    const changed = catalogue.map((c) =>
      c.slug === "basketball-court-1" ? { ...c, status: "INACTIVE" as const } : c.slug === "pickleball-court-2" ? { ...c, status: "MAINTENANCE" as const } : c,
    );
    const result = tariffRows(changed);
    expect(result.some((r) => r.sportSlug === "basketball")).toBe(false);
    expect(result.find((r) => r.sportSlug === "pickleball")!.courts.map((c) => c.bookable)).toEqual([true, false]);
  });

  it("marks coming-soon courts and keeps them out of the lowest price", () => {
    const changed = catalogue.map((c) => (c.slug === "pickleball-court-2" ? { ...c, status: "COMING_SOON" as const } : c));
    const pickleball = tariffRows(changed).find((r) => r.sportSlug === "pickleball")!;
    expect(pickleball.courts.map((c) => [c.bookable, c.comingSoon])).toEqual([[true, false], [false, true]]);
    const cheaper = changed.map((c) => (c.slug === "pickleball-court-2" ? { ...c, price1h: 10_000 } : c));
    expect(lowestHourlyBySport(cheaper).pickleball).toBe(40_000);
  });

  it("knows when a row has monthly plans", () => {
    expect(rows.every(hasMonthlyPlans)).toBe(true);
    expect(hasMonthlyPlans({ monthly: { monthlyPrice1m: null, monthlyPrice3m: null, monthlyPrice6m: null, monthlyPrice12m: null } })).toBe(false);
  });
});

describe("labels", () => {
  it("shortens court names and adds the surface", () => {
    expect(shortCourtName("Badminton Court 1", "Badminton")).toBe("Court 1");
    expect(shortCourtName("Centre Court", "Badminton")).toBe("Centre Court");
    expect(courtDisplayName({ name: "Badminton Court 2", surface: "Wooden Finish (2.5 mm)" })).toBe("Badminton Court 2 – Wooden Finish (2.5 mm)");
    expect(courtDisplayName({ name: "Basketball Court 1", surface: null })).toBe("Basketball Court 1");
  });

  it("finds the lowest hourly price per sport", () => {
    expect(lowestHourlyBySport(catalogue)).toEqual({ badminton: 40_000, pickleball: 40_000, basketball: 70_000, "table-tennis": 40_000 });
  });
});

describe("monthlySavings", () => {
  const plan = (m1: number | null, m3: number | null, m6: number | null, m12: number | null) => ({
    monthlyPrice1m: m1 === null ? null : m1 * 100,
    monthlyPrice3m: m3 === null ? null : m3 * 100,
    monthlyPrice6m: m6 === null ? null : m6 * 100,
    monthlyPrice12m: m12 === null ? null : m12 * 100,
  });
  const saved = (m: ReturnType<typeof plan>) => Object.values(monthlySavings(m)).map(rupees);

  it("is 1-month price × months minus the plan price (₹7,000 court)", () => {
    expect(saved(plan(7_000, 19_500, 37_500, 72_000))).toEqual([null, 1_500, 4_500, 12_000]);
  });

  it("works for the ₹6,000, ₹5,500 and ₹4,500 courts", () => {
    expect(saved(plan(6_000, 16_500, 31_500, 60_000))).toEqual([null, 1_500, 4_500, 12_000]);
    expect(saved(plan(5_500, 15_000, 27_500, 50_000))).toEqual([null, 1_500, 5_500, 16_000]);
    expect(saved(plan(4_500, 12_500, 24_000, 45_000))).toEqual([null, 1_000, 3_000, 9_000]);
  });

  it("matches every published catalogue row", () => {
    for (const c of catalogue) {
      const base = c.monthly.monthlyPrice1m!;
      const s = monthlySavings(c.monthly);
      expect(s.monthlyPrice1m).toBeNull();
      expect(s.monthlyPrice3m).toBe(base * 3 - c.monthly.monthlyPrice3m!);
      expect(s.monthlyPrice6m).toBe(base * 6 - c.monthly.monthlyPrice6m!);
      expect(s.monthlyPrice12m).toBe(base * 12 - c.monthly.monthlyPrice12m!);
    }
  });

  it("follows price changes made in the admin", () => {
    expect(saved(plan(8_000, 20_000, 40_000, 80_000))).toEqual([null, 4_000, 8_000, 16_000]);
  });

  it("shows nothing for a missing plan price, and nothing at all without a 1-month baseline", () => {
    expect(saved(plan(7_000, null, 37_500, null))).toEqual([null, null, 4_500, null]);
    expect(saved(plan(null, 19_500, 37_500, 72_000))).toEqual([null, null, null, null]);
    expect(saved(plan(0, 19_500, 37_500, 72_000))).toEqual([null, null, null, null]);
  });

  it("never reports a zero or negative saving", () => {
    expect(saved(plan(7_000, 21_000, 43_000, 84_000))).toEqual([null, null, null, null]);
  });
});

describe("multi-hour pricing labels", () => {
  it("finds the uniform per-hour rate of Badminton Court 1 (₹450/hour from 2 hours)", () => {
    const row = tariffRows(catalogue).find((r) => r.courts.some((c) => c.slug === "badminton-court-1"))!;
    expect(multiHourRate(row)).toBe(45_000);
    expect(row.longerPrices.slice(0, 6).map(rupees)).toEqual([1_350, 1_800, 2_250, 2_700, 3_150, 3_600]);
  });

  it("has no uniform rate for courts without longer packages or with uneven ones", () => {
    expect(multiHourRate({ price1h: 40_000, price2h: 70_000, longerPrices: [] })).toBe(35_000);
    expect(multiHourRate({ price1h: 40_000, price2h: 70_001 })).toBeNull();
    expect(multiHourRate({ price1h: 50_000, price2h: 90_000, longerPrices: [145_000] })).toBeNull();
    expect(multiHourRate({ price1h: 50_000, price2h: 90_000, longerPrices: [135_000, 180_000] })).toBe(45_000);
  });

  it("describes the applicable rate for the booking summary", () => {
    expect(hourlyPricingLabel(50_000, 1)).toBe("₹500/hour");
    expect(hourlyPricingLabel(90_000, 2)).toBe("₹450/hour × 2 hours");
    expect(hourlyPricingLabel(135_000, 3)).toBe("₹450/hour × 3 hours");
    expect(hourlyPricingLabel(200_000, 3)).toBe("Package price for 3 hours");
  });
});
