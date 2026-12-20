import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { bookings, courtBlocks, courts, payments } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { createBlock } from "@/server/services/admin";
import { createBookingHold, createMonthlyHold, expireStaleHolds, getAvailability, getMonthlyAvailability } from "@/server/services/bookings";
import { recordCapture, startCheckout, verifyCheckout } from "@/server/payments/service";
import { fakePay } from "../fake-razorpay";

const H = 60;
const FAKE = process.env.FAKE_RAZORPAY_URL!;
const customer = { name: "Monthly Player", phone: "+919876543210", email: "monthly@example.com" };

/** The clock the booking service sees (Asia/Kolkata wall time). Only Date is faked: the database keeps real time. */
function setNow(isoWithOffset: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(isoWithOffset));
}

let ids: Record<string, string> = {};
async function courtId(slug: string) {
  if (!ids[slug]) ids = Object.fromEntries((await db.select({ id: courts.id, slug: courts.slug }).from(courts)).map((r) => [r.slug, r.id]));
  return ids[slug]!;
}

async function expectRejected(p: Promise<unknown>, code: DomainError["code"], message?: RegExp) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, `expected ${code}`).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (message) expect((err as DomainError).message).toMatch(message);
}

const monthly = async (slug: string, startMinute: number, months = 1, startDate = "2027-01-01") =>
  createMonthlyHold({ courtId: await courtId(slug), startDate, months, startMinute, customer });
const hourly = async (slug: string, date: string, startMinute: number, duration = 60) =>
  createBookingHold({ courtId: await courtId(slug), date, startMinute, duration, customer });

beforeEach(async () => {
  await db.execute(sql`TRUNCATE bookings, booking_events, payments, court_blocks, payment_webhook_events, notification_deliveries RESTART IDENTITY CASCADE`);
  setNow("2026-12-29T09:00:00+05:30"); // January 2027's monthly booking opened today
});
afterEach(() => vi.useRealTimers());

describe("2-hour bookings reserve two consecutive hours", () => {
  const DAY = "2027-01-05";

  it("11 AM – 1 PM blocks every overlapping start, and 1 PM is the next free slot", async () => {
    await hourly("badminton-court-1", DAY, 11 * H, 120);
    for (const [start, duration] of [
      [11 * H, 60],
      [12 * H, 60],
      [12 * H, 120],
      [10 * H, 120],
    ] as const) {
      await expectRejected(hourly("badminton-court-1", DAY, start, duration), "SLOT_UNAVAILABLE");
    }
    const oneHour = await getAvailability({ date: DAY, duration: 60, courtSlug: "badminton-court-1" });
    const state = (m: number) => oneHour.courts[0]!.slots.find((s) => s.startMinute === m)!.state;
    expect([state(10 * H), state(11 * H), state(12 * H), state(13 * H)]).toEqual(["AVAILABLE", "HELD", "HELD", "AVAILABLE"]);
    const twoHours = await getAvailability({ date: DAY, duration: 120, courtSlug: "badminton-court-1" });
    const state2 = (m: number) => twoHours.courts[0]!.slots.find((s) => s.startMinute === m)!.state;
    expect([state2(10 * H), state2(12 * H), state2(13 * H)]).toEqual(["HELD", "HELD", "AVAILABLE"]);

    const next = await hourly("badminton-court-1", DAY, 13 * H);
    expect([next.startMinute, next.endMinute]).toEqual([13 * H, 14 * H]);
  });

  it("2 PM – 4 PM: the next booking can start at 4 PM", async () => {
    await hourly("badminton-court-2", DAY, 14 * H, 120);
    await expectRejected(hourly("badminton-court-2", DAY, 15 * H, 120), "SLOT_UNAVAILABLE");
    await expect(hourly("badminton-court-2", DAY, 16 * H, 120)).resolves.toMatchObject({ startMinute: 16 * H, endMinute: 18 * H });
  });

  it("lets only one of many simultaneous overlapping requests through", async () => {
    // Every request covers 11 AM – 12 PM, so any two of them overlap and exactly one can win.
    const attempts = await Promise.allSettled([
      hourly("pickleball-court-1", DAY, 11 * H, 120),
      hourly("pickleball-court-1", DAY, 11 * H, 60),
      hourly("pickleball-court-1", DAY, 10 * H, 120),
      hourly("pickleball-court-1", DAY, 10 * H, 180),
      hourly("pickleball-court-1", DAY, 11 * H, 180),
    ]);
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
  });

  it("the database refuses an overlap even without the service (EXCLUDE constraint)", async () => {
    const held = await hourly("basketball-court-1", DAY, 11 * H, 120);
    const err = await db
      .insert(bookings)
      .values({ ...held, id: undefined, code: "SP-RAW222", startMinute: 12 * H, endMinute: 13 * H, days: undefined } as never)
      .then(
        () => null,
        (e: unknown) => String((e as Error)?.cause ?? e),
      );
    expect(err).toMatch(/bookings_no_overlap/);
  });
});

describe("monthly opening rule", () => {
  it("refuses January before 29 December, through the service as well as the UI", async () => {
    setNow("2026-12-28T23:59:00+05:30");
    await expectRejected(monthly("badminton-court-1", 7 * H), "RULE_VIOLATION", /opens on Tuesday, 29 December 2026/);
    const a = await getMonthlyAvailability({ months: 1, courtSlug: "badminton-court-1" });
    expect(a.period).toMatchObject({ startDate: "2027-01-01", opensOn: "2026-12-29", isOpen: false });
    expect(a.courts[0]!.slots).toEqual([]);
  });

  it("opens at midnight IST exactly 3 days before the month", async () => {
    setNow("2026-12-29T00:00:30+05:30");
    const a = await getMonthlyAvailability({ months: 1, courtSlug: "badminton-court-1" });
    expect(a.period).toMatchObject({ isOpen: true, endDate: "2027-01-31", playingDays: 26 });
    await expect(monthly("badminton-court-1", 7 * H)).resolves.toMatchObject({ kind: "MONTHLY", date: "2027-01-01", endDate: "2027-01-31", planMonths: 1 });
  });

  it("refuses months other than the upcoming one, and closes when the month begins", async () => {
    await expectRejected(monthly("badminton-court-1", 7 * H, 1, "2027-02-01"), "RULE_VIOLATION", /upcoming month/);
    await expectRejected(monthly("badminton-court-1", 7 * H, 1, "2027-01-15"), "RULE_VIOLATION");
    setNow("2027-01-01T08:00:00+05:30");
    await expectRejected(monthly("badminton-court-1", 7 * H, 1, "2027-01-01"), "RULE_VIOLATION", /already started/);
  });
});

describe("monthly rentals", () => {
  it("charges the court's rate-card plan price, computed on the server", async () => {
    const one = await monthly("badminton-court-1", 7 * H, 1);
    const three = await monthly("badminton-court-1", 8 * H, 3);
    expect(one.total).toBe(700_000);
    expect(three).toMatchObject({ total: 1_950_000, date: "2027-01-01", endDate: "2027-03-31", planMonths: 3, endMinute: 9 * H });
    const a = await getMonthlyAvailability({ months: 3, courtSlug: "pickleball-court-1" });
    expect(a.courts[0]!.price).toBe(1_500_000);
  });

  it("books 6- and 12-month long-term plans at the rate-card price, over whole calendar months", async () => {
    const six = await monthly("badminton-court-1", 6 * H, 6); // 6 AM opening hour
    const twelve = await monthly("badminton-court-1", 23 * H, 12); // 11 PM – 12 AM
    expect(six).toMatchObject({ kind: "MONTHLY", total: 3_750_000, date: "2027-01-01", endDate: "2027-06-30", planMonths: 6, endMinute: 7 * H });
    expect(twelve).toMatchObject({ kind: "MONTHLY", total: 7_200_000, date: "2027-01-01", endDate: "2027-12-31", planMonths: 12, endMinute: 24 * H });
    expect(six.status).toBe("PENDING"); // not confirmed before payment
    const a = await getMonthlyAvailability({ months: 12, courtSlug: "pickleball-court-1" });
    expect(a.courts[0]!.price).toBe(5_000_000);
    const checkout = await startCheckout(twelve);
    expect(checkout.amount).toBe(7_200_000);
  });

  it("refuses monthly plans on a coming-soon court and plan lengths other than 1, 3, 6 or 12", async () => {
    await expectRejected(monthly("pickleball-court-2", 9 * H, 1), "SLOT_UNAVAILABLE", /coming soon/);
    await expectRejected(monthly("pickleball-court-2", 9 * H, 12), "SLOT_UNAVAILABLE", /coming soon/);
    const id = await courtId("badminton-court-1");
    for (const months of [2, 4, 9, 24]) {
      await expectRejected(createMonthlyHold({ courtId: id, startDate: "2027-01-01", months, startMinute: 9 * H, customer }), "INVALID_INPUT");
    }
    expect((await getMonthlyAvailability({ months: 1 })).courts.map((c) => c.courtSlug)).not.toContain("pickleball-court-2");
  });

  it("refuses a plan the court doesn't offer, and slots that aren't 1 hour on the hour", async () => {
    const id = await courtId("badminton-court-2");
    const [before] = await db.select().from(courts).where(eq(courts.id, id));
    try {
      await db.update(courts).set({ monthlyPrice3m: null }).where(eq(courts.id, id));
      await expectRejected(monthly("badminton-court-2", 7 * H, 3), "RULE_VIOLATION", /doesn't offer a 3-month plan/);
      await expectRejected(monthly("badminton-court-2", 7 * H + 30, 1), "RULE_VIOLATION");
      await expectRejected(monthly("badminton-court-2", 5 * H, 1), "RULE_VIOLATION"); // before 6 AM
      await expectRejected(monthly("badminton-court-2", 24 * H, 1), "RULE_VIOLATION"); // midnight
      await expectRejected(createMonthlyHold({ courtId: id, startDate: "2027-01-01", months: 2, startMinute: 7 * H, customer }), "INVALID_INPUT");
    } finally {
      await db.update(courts).set({ monthlyPrice3m: before!.monthlyPrice3m }).where(eq(courts.id, id));
    }
  });

  it("monthly rentals can't overlap each other, including a 3-month plan over a 1-month one", async () => {
    await monthly("pickleball-court-1", 9 * H, 1);
    await expectRejected(monthly("pickleball-court-1", 9 * H, 1), "SLOT_UNAVAILABLE");
    await expectRejected(monthly("pickleball-court-1", 9 * H, 3), "SLOT_UNAVAILABLE");
    await expectRejected(monthly("pickleball-court-1", 9 * H, 12), "SLOT_UNAVAILABLE");
    await expect(monthly("pickleball-court-1", 10 * H, 3)).resolves.toBeDefined();
    const a = await getMonthlyAvailability({ months: 1, courtSlug: "pickleball-court-1" });
    const state = (m: number) => a.courts[0]!.slots.find((s) => s.startMinute === m)!.state;
    expect([state(9 * H), state(10 * H), state(11 * H)]).toEqual(["HELD", "HELD", "AVAILABLE"]);
  });

  it("a monthly rental refuses a time already booked by the hour on any playing day", async () => {
    await hourly("badminton-court-1", "2027-01-05", 18 * H, 120); // Tue 6–8 PM
    await expectRejected(monthly("badminton-court-1", 19 * H), "SLOT_UNAVAILABLE", /Tuesday, 5 January 2027/);
    await expect(monthly("badminton-court-1", 20 * H)).resolves.toBeDefined();
  });

  it("hourly bookings can't take a monthly rental's slot on Monday–Saturday, but Sundays stay open", async () => {
    await monthly("basketball-court-1", 8 * H);
    await expectRejected(hourly("basketball-court-1", "2027-01-05", 8 * H), "SLOT_UNAVAILABLE"); // Tuesday
    await expectRejected(hourly("basketball-court-1", "2027-01-09", 7 * H, 120), "SLOT_UNAVAILABLE"); // Saturday, 7–9 overlaps 8–9
    await expect(hourly("basketball-court-1", "2027-01-03", 8 * H)).resolves.toBeDefined(); // Sunday
    await expect(hourly("basketball-court-1", "2027-01-05", 9 * H)).resolves.toBeDefined(); // the next hour
    const day = await getAvailability({ date: "2027-01-06", duration: 60, courtSlug: "basketball-court-1" });
    expect(day.courts[0]!.slots.find((s) => s.startMinute === 8 * H)!.state).toBe("HELD");
  });

  it("refuses a period that a court block touches on a playing day, and blocks refuse active rentals", async () => {
    const id = await courtId("badminton-court-2");
    await db.insert(courtBlocks).values({ courtId: id, type: "MAINTENANCE", startDate: "2027-01-12", endDate: "2027-01-12", startMinute: 7 * H, endMinute: 8 * H, reason: "Floor polish" });
    await expectRejected(monthly("badminton-court-2", 7 * H), "SLOT_UNAVAILABLE", /Floor polish/);
    // A Sunday-only block doesn't touch a Monday–Saturday rental.
    await db.insert(courtBlocks).values({ courtId: id, type: "BLOCKED", startDate: "2027-01-10", endDate: "2027-01-10", startMinute: null, endMinute: null, reason: "Sunday event" });
    await expect(monthly("badminton-court-2", 9 * H)).resolves.toBeDefined();
    await expect(createBlock({ courtId: id, type: "BLOCKED", startDate: "2027-01-20", endDate: "2027-01-20", startMinute: 9 * H, endMinute: 10 * H, reason: "Event" }, null as unknown as string)).rejects.toThrow(/monthly rental/);
    await expect(createBlock({ courtId: id, type: "BLOCKED", startDate: "2027-01-17", endDate: "2027-01-17", startMinute: 9 * H, endMinute: 10 * H, reason: "Sunday" }, null as unknown as string)).resolves.toBeDefined();
  });

  it("only one of several simultaneous monthly requests for the same slot wins", async () => {
    const attempts = await Promise.allSettled([monthly("badminton-court-1", 10 * H, 1), monthly("badminton-court-1", 10 * H, 3), monthly("badminton-court-1", 10 * H, 1), hourly("badminton-court-1", "2027-01-04", 10 * H)]);
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
  });

  it("an expired, unpaid monthly hold stops blocking the slot", async () => {
    const held = await monthly("pickleball-court-1", 12 * H);
    await db.update(bookings).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(bookings.id, held.id));
    await expect(hourly("pickleball-court-1", "2027-01-06", 12 * H)).resolves.toBeDefined();
    expect((await db.select().from(bookings).where(eq(bookings.id, held.id)))[0]!.status).toBe("EXPIRED");
    expect(await expireStaleHolds(db)).toBe(0);
  });
});

describe("monthly payments", () => {
  it("pays through Razorpay, confirms once, and ignores duplicate callbacks", async () => {
    const booking = await monthly("badminton-court-1", 17 * H, 3);
    const checkout = await startCheckout(booking);
    expect(checkout.amount).toBe(1_950_000);
    const paid = await fakePay(FAKE, checkout.orderId, "captured");
    const result = await verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });
    expect(result.status).toBe("CONFIRMED");
    expect(await recordCapture({ orderId: checkout.orderId, paymentId: paid.paymentId, amount: booking.total })).toBe("duplicate");
    const rows = await db.select().from(payments).where(eq(payments.bookingId, booking.id));
    expect(rows.filter((p) => p.status === "PAID").map((p) => p.amount)).toEqual([1_950_000]);
    // Confirmed rentals occupy the slot for the whole period.
    const late = await getAvailability({ date: "2027-01-26", duration: 60, courtSlug: "badminton-court-1" });
    expect(late.courts[0]!.slots.find((s) => s.startMinute === 17 * H)!.state).toBe("BOOKED");
  });

  it("refuses a captured amount that differs from the plan price", async () => {
    const booking = await monthly("badminton-court-2", 18 * H, 1);
    const checkout = await startCheckout(booking);
    const paid = await fakePay(FAKE, checkout.orderId, "captured", 700_000); // ₹7,000 instead of ₹6,000
    await expect(verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature })).rejects.toThrow();
    expect((await db.select().from(bookings).where(eq(bookings.id, booking.id)))[0]!.status).not.toBe("CONFIRMED");
  });
});

describe("hourly booking window — next month opens 3 days before it starts (IST)", () => {
  it("refuses January hourly bookings on 28 December, through the API's own checks, and opens them at midnight IST on the 29th", async () => {
    setNow("2026-12-28T23:59:00+05:30");
    await expectRejected(hourly("badminton-court-1", "2027-01-04", 10 * H), "RULE_VIOLATION", /January 2027 open on Tuesday, 29 December 2026/);
    await expectRejected(getAvailability({ date: "2027-01-04", duration: 60, courtSlug: "badminton-court-1" }), "RULE_VIOLATION");
    // The rest of December stays open.
    await expect(hourly("badminton-court-1", "2026-12-31", 10 * H)).resolves.toMatchObject({ date: "2026-12-31" });

    setNow("2026-12-29T00:00:30+05:30"); // still 28 December in UTC
    await expect(hourly("badminton-court-1", "2027-01-04", 10 * H)).resolves.toMatchObject({ date: "2027-01-04", total: 50_000 });
    await expect(hourly("badminton-court-1", "2027-01-31", 10 * H)).resolves.toMatchObject({ date: "2027-01-31" });
    // February is still closed.
    await expectRejected(hourly("badminton-court-1", "2027-02-01", 10 * H), "RULE_VIOLATION", /up to Sunday, 31 January 2027/);
  });

  it("February opens on 29 January; March on 26 February 2027 and 27 February 2028 (leap year)", async () => {
    setNow("2027-01-28T12:00:00+05:30");
    await expectRejected(hourly("pickleball-court-1", "2027-02-01", 10 * H), "RULE_VIOLATION");
    setNow("2027-01-29T12:00:00+05:30");
    await expect(hourly("pickleball-court-1", "2027-02-01", 10 * H)).resolves.toBeDefined();

    setNow("2027-02-25T12:00:00+05:30");
    await expectRejected(hourly("pickleball-court-1", "2027-03-02", 10 * H), "RULE_VIOLATION", /26 February 2027/);
    setNow("2027-02-26T12:00:00+05:30");
    await expect(hourly("pickleball-court-1", "2027-03-02", 10 * H)).resolves.toBeDefined();

    setNow("2028-02-26T12:00:00+05:30");
    await expectRejected(hourly("pickleball-court-1", "2028-03-02", 10 * H), "RULE_VIOLATION", /27 February 2028/);
    setNow("2028-02-27T12:00:00+05:30");
    await expect(hourly("pickleball-court-1", "2028-03-02", 10 * H)).resolves.toBeDefined();
  });

  it("existing bookings in a closed month are untouched, and monthly plans keep their own window", async () => {
    // A confirmed January booking made under the earlier rolling window.
    const existing = await hourly("basketball-court-1", "2027-01-20", 10 * H);
    const checkout = await startCheckout(existing);
    const paid = await fakePay(FAKE, checkout.orderId, "captured");
    await verifyCheckout({ code: existing.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });

    setNow("2026-12-27T12:00:00+05:30"); // January closed again for new hourly bookings
    const [row] = await db.select().from(bookings).where(eq(bookings.id, existing.id));
    expect(row!.status).toBe("CONFIRMED");
    // Monthly plans: unchanged rule (also closed until 29 December).
    await expectRejected(monthly("badminton-court-1", 10 * H), "RULE_VIOLATION", /opens on/);
    setNow("2026-12-29T12:00:00+05:30");
    expect((await getMonthlyAvailability({ months: 1, courtSlug: "badminton-court-1" })).period.isOpen).toBe(true);
  });
});
