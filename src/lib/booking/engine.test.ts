import { describe, expect, it } from "vitest";
import { COURTS } from "../../../scripts/lib/catalogue";
import { computeAvailability, hasConfiguredPrice, priceForDuration, priceForSlots, rateTiers, twoHourSaving, type CourtForAvailability } from "./engine";
import { checkSlotRules, DEFAULT_BOOKING_HOURS, describeHours, hourMarks, normalizeBookingHours, startTimes } from "./rules";

const H = 60;

/** The six catalogue courts, as the engine sees them (prices straight from the rate card). */
const courts: CourtForAvailability[] = COURTS.map((c) => ({
  id: c.slug,
  slug: c.slug,
  name: c.name,
  sportSlug: c.sport,
  status: "ACTIVE",
  price1h: c.price1h,
  price2h: c.price2h,
  longerPrices: c.longerPrices ?? [],
}));
const court = (slug: string) => courts.find((c) => c.slug === slug)!;

const base = { date: "2026-10-20", courts, bookings: [], blocks: [], nowMinute: null };
const slotOf = (result: ReturnType<typeof computeAvailability>, courtId: string, start: number) =>
  result.courts.find((c) => c.courtId === courtId)!.slots.find((s) => s.startMinute === start)!;

describe("priceForDuration — exact rate-card prices (paise)", () => {
  const expected: [string, number, number][] = [
    ["badminton-court-1", 50_000, 90_000], // Green Mat 5 mm: ₹500 / ₹900
    ["badminton-court-2", 40_000, 70_000], // Wooden Finish 2.5 mm: ₹400 / ₹700
    ["pickleball-court-1", 40_000, 70_000], // ₹400 / ₹700
    ["pickleball-court-2", 40_000, 70_000], // same published tariff
    ["basketball-court-1", 70_000, 130_000], // ₹700 / ₹1,300
    ["table-tennis-table-1", 40_000, 70_000], // ₹400 / ₹700 (table tennis price list)
  ];
  for (const [slug, oneHour, twoHours] of expected) {
    it(`${slug}: ₹${oneHour / 100} for 1 hour, ₹${twoHours / 100} for 2 hours`, () => {
      expect(priceForDuration(court(slug), 60)).toBe(oneHour);
      expect(priceForDuration(court(slug), 120)).toBe(twoHours);
    });
  }

  it("two-hour prices are package prices, not twice the hourly price", () => {
    for (const c of courts) expect(priceForDuration(c, 120)).toBeLessThan(priceForDuration(c, 60) * 2);
    expect(twoHourSaving(court("badminton-court-1"))).toBe(10_000);
    expect(twoHourSaving(court("basketball-court-1"))).toBe(10_000);
    expect(twoHourSaving({ price1h: 50_000, price2h: 120_000 })).toBe(0);
  });
});

describe("priceForSlots — cumulative package prices for any number of slots", () => {
  const badminton1 = () => court("badminton-court-1");

  it("Badminton Court 1: ₹500 for exactly 1 hour, ₹450 per hour for 2 hours or more", () => {
    // The requested rate card: 1 h ₹500, then hours × ₹450.
    const expected = [50_000, 90_000, 135_000, 180_000, 225_000, 270_000, 315_000, 360_000];
    expect(expected.map((_, i) => priceForSlots(badminton1(), i + 1))).toEqual(expected);
    for (let n = 2; n <= 24; n++) expect(priceForSlots(badminton1(), n)).toBe(n * 45_000);
    expect(priceForDuration(badminton1(), 180)).toBe(135_000);
    expect(rateTiers(badminton1()).slice(0, 4)).toEqual([50_000, 90_000, 135_000, 180_000]);
    expect(hasConfiguredPrice(badminton1(), 3)).toBe(true);
    expect(hasConfiguredPrice(badminton1(), 24)).toBe(true);
  });

  it("adding or removing an hour moves the price by the per-hour rate (₹500 → ₹900 → ₹1,350 → ₹900)", () => {
    const steps = [1, 2, 3, 2].map((n) => priceForSlots(badminton1(), n));
    expect(steps).toEqual([50_000, 90_000, 135_000, 90_000]);
  });

  it("every court: each hour after the second adds half its own 2-hour price", () => {
    // ₹500 / ₹900 → 1 h ₹500, 2 h ₹900, 3 h ₹1,350, 4 h ₹1,800, 5 h ₹2,250 (no packages configured).
    const generic = { price1h: 50_000, price2h: 90_000 };
    expect([1, 2, 3, 4, 5].map((n) => priceForSlots(generic, n))).toEqual([50_000, 90_000, 135_000, 180_000, 225_000]);
    // Each court uses its own rates, not ₹450.
    expect([1, 2, 3, 4, 5].map((n) => priceForSlots(court("badminton-court-2"), n))).toEqual([40_000, 70_000, 105_000, 140_000, 175_000]);
    expect([3, 4, 5].map((n) => priceForSlots(court("basketball-court-1"), n))).toEqual([195_000, 260_000, 325_000]);
    expect(priceForSlots(court("table-tennis-table-1"), 2)).toBe(70_000);
    for (const c of courts) for (let n = 2; n <= 24; n++) expect(priceForSlots(c, n)).toBe(Math.round(c.price2h / 2) * (n - 2) + c.price2h);
    // An odd-paise 2-hour price rounds the extra hour to whole paise.
    expect(priceForSlots({ price1h: 50_001, price2h: 90_001 }, 3)).toBe(90_001 + 45_001);
    // A partial package list: 4 slots = 2 + 2 (₹1,800, cheaper than ₹1,450 + ₹450), 5 slots = that + ₹450.
    expect(priceForSlots({ price1h: 50_000, price2h: 90_000, longerPrices: [145_000] }, 5)).toBe(225_000);
  });

  it("uses newly configured packages as soon as they exist (scalable tiers)", () => {
    const c = { price1h: 50_000, price2h: 90_000, longerPrices: [145_000, 180_000, 210_000] };
    expect([1, 2, 3, 4, 5].map((n) => priceForSlots(c, n))).toEqual([50_000, 90_000, 145_000, 180_000, 210_000]);
    // Beyond the last package: + half the 2-hour price (₹450) beats + the 1-hour price (₹500).
    expect(priceForSlots(c, 6)).toBe(210_000 + 45_000);
    expect(priceForSlots(c, 18)).toBeGreaterThan(priceForSlots(c, 17));
  });

  it("never prices a longer booking below a shorter one with sane packages", () => {
    for (const c of courts) for (let n = 2; n <= 18; n++) expect(priceForSlots(c, n)).toBeGreaterThan(priceForSlots(c, n - 1));
  });

  it("rejects impossible slot counts", () => {
    expect(() => priceForSlots(badminton1(), 0)).toThrow();
    expect(() => priceForSlots(badminton1(), 1.5)).toThrow();
    expect(() => priceForSlots(badminton1(), 25)).toThrow();
  });
});

describe("computeAvailability — prices", () => {
  it("charges the same price at every hour of the day (no peak surcharge)", () => {
    for (const duration of [60, 120] as const) {
      const result = computeAvailability({ ...base, duration });
      for (const c of result.courts) {
        const prices = new Set(c.slots.map((s) => s.price));
        expect(prices.size).toBe(1);
        expect([...prices][0]).toBe(priceForDuration(court(c.courtSlug), duration));
      }
    }
  });

  it("evening and weekend slots cost the same as morning ones", () => {
    for (const date of ["2026-10-17", "2026-10-18", "2026-10-20"]) {
      const result = computeAvailability({ ...base, date, duration: 60 });
      expect(slotOf(result, "basketball-court-1", 7 * H).price).toBe(70_000);
      expect(slotOf(result, "basketball-court-1", 19 * H).price).toBe(70_000);
      expect(slotOf(result, "badminton-court-1", 18 * H).price).toBe(50_000);
    }
  });

  it("does not expose a peak flag on slots", () => {
    const result = computeAvailability({ ...base, duration: 60 });
    expect(Object.keys(slotOf(result, "pickleball-court-1", 18 * H))).not.toContain("isPeak");
  });
});

describe("booking hours", () => {
  it("defaults to 6 AM – 12 AM (midnight)", () => {
    expect(DEFAULT_BOOKING_HOURS).toEqual({ openMinute: 6 * H, closeMinute: 24 * H });
    expect(hourMarks()).toHaveLength(18);
    expect(describeHours(DEFAULT_BOOKING_HOURS)).toBe("6:00 AM – 12:00 AM (midnight)");
  });

  it("offers hourly one-hour slots from opening, the last one ending at closing", () => {
    const times = startTimes(60);
    expect(times[0]).toBe(6 * H);
    expect(times.at(-1)).toBe(23 * H); // 11 PM – 12 AM is the last one-hour slot
    expect(times).toHaveLength(18);
  });

  it("offers two-hour slots that never run past closing", () => {
    const times = startTimes(120);
    expect(times[0]).toBe(6 * H);
    expect(times.at(-1)).toBe(22 * H); // 10 PM – 12 AM is the last two-hour slot
    expect(times.every((s) => s + 120 <= 24 * H)).toBe(true);
  });

  it("follows configured hours", () => {
    const hours = { openMinute: 7 * H, closeMinute: 22 * H };
    expect(startTimes(60, hours)[0]).toBe(7 * H);
    expect(startTimes(120, hours).at(-1)).toBe(20 * H);
    expect(checkSlotRules(7 * H, 60, hours)).toBeNull();
    expect(checkSlotRules(21 * H, 60, hours)).toBeNull();
    expect(checkSlotRules(6 * H, 60, hours)?.code).toBe("OUTSIDE_HOURS");
    expect(checkSlotRules(22 * H, 60, hours)?.code).toBe("OUTSIDE_HOURS");
    const result = computeAvailability({ ...base, duration: 60, hours });
    expect(result.courts[0]!.slots).toHaveLength(15);
  });

  it("normalizes stored hours exactly like the database trigger (invalid → defaults)", () => {
    expect(normalizeBookingHours({ openMinute: 360, closeMinute: 1380 })).toEqual({ openMinute: 360, closeMinute: 1380 });
    expect(normalizeBookingHours({ openMinute: 0, closeMinute: 1440 })).toEqual({ openMinute: 0, closeMinute: 1440 });
    expect(normalizeBookingHours({})).toEqual(DEFAULT_BOOKING_HOURS);
    expect(normalizeBookingHours(null)).toEqual(DEFAULT_BOOKING_HOURS);
    expect(normalizeBookingHours({ openMinute: 480 })).toEqual({ openMinute: 480, closeMinute: 1440 }); // missing key → its default
    for (const bad of [
      { openMinute: 450, closeMinute: 1320 }, // not on the hour
      { openMinute: 1320, closeMinute: 420 }, // closes before opening
      { openMinute: 600, closeMinute: 600 }, // empty
      { openMinute: -60, closeMinute: 600 },
      { openMinute: 420, closeMinute: 1500 },
      { openMinute: "420", closeMinute: 1320 },
      { openMinute: null, closeMinute: 1320 },
      { openMinute: 420.5, closeMinute: 1320 },
    ]) {
      expect(normalizeBookingHours(bad)).toEqual(DEFAULT_BOOKING_HOURS);
    }
  });
});

describe("checkSlotRules — durations and alignment", () => {
  it("allows the first and last hour of the day", () => {
    expect(checkSlotRules(6 * H, 60)).toBeNull();
    expect(checkSlotRules(23 * H, 60)).toBeNull(); // 11 PM – 12 AM
    expect(checkSlotRules(22 * H, 120)).toBeNull(); // 10 PM – 12 AM
  });

  it("rejects anything before opening or ending after closing", () => {
    expect(checkSlotRules(5 * H, 60)?.code).toBe("OUTSIDE_HOURS");
    expect(checkSlotRules(5 * H, 120)?.code).toBe("OUTSIDE_HOURS");
    expect(checkSlotRules(23 * H, 120)?.code).toBe("OUTSIDE_HOURS"); // would end at 1 AM
    expect(checkSlotRules(24 * H, 60)?.code).toBe("OUTSIDE_HOURS");
  });

  it("accepts any whole number of one-hour slots starting on the hour", () => {
    expect(checkSlotRules(9 * H, 90)?.code).toBe("INVALID_DURATION");
    expect(checkSlotRules(9 * H, 30)?.code).toBe("INVALID_DURATION");
    expect(checkSlotRules(9 * H, 0)?.code).toBe("INVALID_DURATION");
    expect(checkSlotRules(9 * H + 30, 60)?.code).toBe("MISALIGNED");
    expect(checkSlotRules(9 * H, 120)).toBeNull();
    expect(checkSlotRules(9 * H, 180)).toBeNull();
    expect(checkSlotRules(9 * H, 5 * H)).toBeNull();
  });

  it("never lets a multi-slot booking run past closing or start before opening", () => {
    expect(checkSlotRules(21 * H, 3 * H)).toBeNull(); // 9 PM – midnight
    expect(checkSlotRules(22 * H, 3 * H)?.code).toBe("OUTSIDE_HOURS");
    expect(checkSlotRules(5 * H, 2 * H)?.code).toBe("OUTSIDE_HOURS");
    expect(checkSlotRules(6 * H, 18 * H)).toBeNull(); // the whole day
    expect(checkSlotRules(6 * H, 19 * H)?.code).toBe("OUTSIDE_HOURS");
  });
});

describe("computeAvailability — slot states", () => {
  it("returns all six courts with 18 one-hour slots each (6 AM – midnight)", () => {
    const result = computeAvailability({ ...base, duration: 60 });
    expect(result.courts).toHaveLength(6);
    for (const c of result.courts) expect(c.slots).toHaveLength(18);
  });

  it("leaves coming-soon courts out of availability", () => {
    const result = computeAvailability({
      ...base,
      duration: 60,
      courts: courts.map((c) => (c.slug === "pickleball-court-2" ? { ...c, status: "COMING_SOON" as const } : c)),
    });
    expect(result.courts.map((c) => c.courtSlug)).not.toContain("pickleball-court-2");
    expect(result.courts.map((c) => c.courtSlug)).toContain("pickleball-court-1");
  });

  it("has no fixed badminton closure: 5–7 PM is bookable on every court", () => {
    for (const duration of [60, 120] as const) {
      const result = computeAvailability({ ...base, duration });
      for (const c of courts) {
        expect(slotOf(result, c.id, 17 * H).state).toBe("AVAILABLE");
        expect(slotOf(result, c.id, 18 * H).state).toBe("AVAILABLE");
      }
    }
  });

  it("blocks a slot only on the booked court", () => {
    const result = computeAvailability({
      ...base,
      duration: 60,
      bookings: [{ courtId: "badminton-court-1", startMinute: 19 * H, endMinute: 20 * H, held: false }],
    });
    expect(slotOf(result, "badminton-court-1", 19 * H).state).toBe("BOOKED");
    expect(slotOf(result, "badminton-court-2", 19 * H).state).toBe("AVAILABLE");
  });

  it("needs both hours free for a two-hour booking", () => {
    const result = computeAvailability({
      ...base,
      duration: 120,
      bookings: [{ courtId: "pickleball-court-1", startMinute: 20 * H, endMinute: 21 * H, held: false }],
    });
    expect(slotOf(result, "pickleball-court-1", 19 * H).state).toBe("BOOKED"); // 7–9 overlaps 8–9
    expect(slotOf(result, "pickleball-court-1", 20 * H).state).toBe("BOOKED"); // 8–10
    expect(slotOf(result, "pickleball-court-1", 18 * H).state).toBe("AVAILABLE"); // 6–8
  });

  it("a two-hour booking occupies both of its one-hour slots", () => {
    const result = computeAvailability({
      ...base,
      duration: 60,
      bookings: [{ courtId: "basketball-court-1", startMinute: 19 * H, endMinute: 21 * H, held: false }],
    });
    expect(slotOf(result, "basketball-court-1", 19 * H).state).toBe("BOOKED");
    expect(slotOf(result, "basketball-court-1", 20 * H).state).toBe("BOOKED");
    expect(slotOf(result, "basketball-court-1", 21 * H).state).toBe("AVAILABLE");
  });

  it("shows unpaid holds as HELD", () => {
    const result = computeAvailability({
      ...base,
      duration: 60,
      bookings: [{ courtId: "pickleball-court-2", startMinute: 9 * H, endMinute: 10 * H, held: true }],
    });
    expect(slotOf(result, "pickleball-court-2", 9 * H).state).toBe("HELD");
  });

  it("applies maintenance and blocks, and hides inactive courts", () => {
    const result = computeAvailability({
      ...base,
      duration: 60,
      courts: [...courts.slice(0, 4), { ...court("basketball-court-1"), status: "INACTIVE" }],
      blocks: [
        { courtId: "pickleball-court-1", type: "MAINTENANCE", startMinute: null, endMinute: null, reason: "Resurfacing" },
        { courtId: "badminton-court-2", type: "BLOCKED", startMinute: 8 * H, endMinute: 10 * H, reason: "Private event" },
      ],
    });
    expect(result.courts).toHaveLength(4);
    expect(slotOf(result, "pickleball-court-1", 12 * H)).toMatchObject({ state: "MAINTENANCE", label: "Resurfacing" });
    expect(slotOf(result, "badminton-court-2", 9 * H)).toMatchObject({ state: "BLOCKED", label: "Private event" });
    expect(slotOf(result, "badminton-court-2", 10 * H).state).toBe("AVAILABLE");
  });

  it("marks slots that have started as PAST on today's date", () => {
    const result = computeAvailability({ ...base, duration: 60, nowMinute: 9 * H + 5 });
    expect(slotOf(result, "basketball-court-1", 9 * H).state).toBe("PAST");
    expect(slotOf(result, "basketball-court-1", 10 * H).state).toBe("AVAILABLE");
  });
});
