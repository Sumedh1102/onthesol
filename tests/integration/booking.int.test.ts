import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { bookingEvents, bookings, cashRefunds, courts, payments, settings, sports } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { addDays, todayInTz } from "@/lib/time";
import { createBookingHold, expireStaleHolds, getAvailability, releaseHold } from "@/server/services/bookings";
import { cancelBooking, cancelPaidBooking, completeCashRefund, createBlock, recordCashRefund, refundCancelledBooking, updateBookingHours, updateCourt } from "@/server/services/admin";
import { checkoutSignature } from "@/server/payments/razorpay";
import { checkBookingPayment, reconcilePayments, recordCapture, recordFailure, releaseUnpaidHold, resumeCheckout, startCheckout, verifyCheckout } from "@/server/payments/service";
import { fakePay } from "../fake-razorpay";
import { CATALOGUE_SETTING, upgradeCatalogue } from "../../scripts/lib/setup";
import { CATALOGUE_REVISION, COURTS, SPORTS } from "../../scripts/lib/catalogue";

const H = 60;
const FAKE = process.env.FAKE_RAZORPAY_URL!;
const DAY = addDays(todayInTz(), 3);
const customer = { name: "Test Player", phone: "+919876543210", email: "player@example.com" };

let courtIds: Record<string, string> = {};

async function courtId(slug: string) {
  if (!courtIds[slug]) {
    const rows = await db.select({ id: courts.id, slug: courts.slug }).from(courts);
    courtIds = Object.fromEntries(rows.map((r) => [r.slug, r.id]));
  }
  return courtIds[slug]!;
}

async function hold(slug: string, startMinute: number, duration = 60, date = DAY, sportSlug?: string) {
  return createBookingHold({ courtId: await courtId(slug), date, startMinute, duration, customer, sportSlug });
}

async function expectRejected(p: Promise<unknown>, code: DomainError["code"]) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, `expected ${code}`).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  return err as DomainError;
}

async function slotState(slug: string, start: number, duration = 60) {
  const a = await getAvailability({ date: DAY, duration, courtSlug: slug });
  return a.courts[0]!.slots.find((s) => s.startMinute === start)!.state;
}

/** Hold + Razorpay order + customer pays at the (fake) gateway → returns what Checkout would hand the browser. */
async function holdAndPay(slug: string, start: number, duration = 60, status: "captured" | "authorized" = "captured") {
  const booking = await hold(slug, start, duration);
  const checkout = await startCheckout(booking);
  const paid = await fakePay(FAKE, checkout.orderId, status);
  return { booking, checkout, paid };
}

beforeEach(async () => {
  await db.execute(sql`TRUNCATE bookings, booking_events, payments, court_blocks, payment_webhook_events, notification_deliveries RESTART IDENTITY CASCADE`);
});

afterAll(async () => {
  await (globalThis as { __smashpointPool?: { end(): Promise<void> } }).__smashpointPool?.end();
});

/** The catalogue rates as stored, in paise: [hourly rate, legacy 2-hour package (stored, no longer charged)]. */
const RATES: Record<string, [number, number]> = {
  "badminton-court-1": [50_000, 90_000],
  "badminton-court-2": [40_000, 70_000],
  "pickleball-court-1": [40_000, 70_000],
  "pickleball-court-2": [40_000, 70_000],
  "basketball-court-1": [70_000, 130_000],
  "table-tennis-table-1": [40_000, 70_000],
};
/** Pickleball Court 2 is "coming soon": its prices are stored, but it can't be booked yet. */
const BOOKABLE_RATES = Object.entries(RATES).filter(([slug]) => slug !== "pickleball-court-2");

/** Merges keys into the `booking` settings document (read by the app and the rules trigger). */
async function patchBookingSettings(patch: Record<string, unknown>) {
  await db.update(settings).set({ value: sql`${settings.value} || ${JSON.stringify(patch)}::jsonb` }).where(eq(settings.key, "booking"));
}
async function resetBookingHours() {
  await db.update(settings).set({ value: sql`${settings.value} - 'openMinute' - 'closeMinute'` }).where(eq(settings.key, "booking"));
}

describe("catalogue", () => {
  it("has exactly 2 badminton, 2 pickleball, 1 basketball court and 1 table tennis table; Pickleball Court 2 is coming soon", async () => {
    const rows = await db.select({ slug: courts.slug, status: courts.status }).from(courts);
    expect(rows.map((r) => r.slug).sort()).toEqual([
      "badminton-court-1",
      "badminton-court-2",
      "basketball-court-1",
      "pickleball-court-1",
      "pickleball-court-2",
      "table-tennis-table-1",
    ]);
    expect(rows.find((r) => r.slug === "pickleball-court-2")!.status).toBe("COMING_SOON");
    expect(rows.find((r) => r.slug === "table-tennis-table-1")!.status).toBe("ACTIVE");
    const a = await getAvailability({ date: DAY, duration: 60 });
    expect(a.courts.map((c) => c.courtSlug)).toEqual(["badminton-court-1", "badminton-court-2", "pickleball-court-1", "basketball-court-1", "table-tennis-table-1"]);
  });

  it("stores the rate card: exact 1 h / 2 h prices, monthly plans and badminton surfaces", async () => {
    const rows = await db.select().from(courts);
    for (const [slug, [h1, h2]] of Object.entries(RATES)) {
      const c = rows.find((r) => r.slug === slug)!;
      expect([c.price1h, c.price2h]).toEqual([h1, h2]);
    }
    const bySlug = (slug: string) => rows.find((r) => r.slug === slug)!;
    expect(bySlug("badminton-court-1")).toMatchObject({ surface: "Green Mat (5 mm)", monthlyPrice1m: 700_000, monthlyPrice3m: 1_950_000, monthlyPrice6m: 3_750_000, monthlyPrice12m: 7_200_000 });
    expect(bySlug("badminton-court-2")).toMatchObject({ surface: "Wooden Finish (2.5 mm)", monthlyPrice1m: 600_000, monthlyPrice3m: 1_650_000, monthlyPrice6m: 3_150_000, monthlyPrice12m: 6_000_000 });
    for (const slug of ["pickleball-court-1", "pickleball-court-2"]) {
      expect(bySlug(slug)).toMatchObject({ monthlyPrice1m: 550_000, monthlyPrice3m: 1_500_000, monthlyPrice6m: 2_750_000, monthlyPrice12m: 5_000_000 });
    }
    expect(bySlug("basketball-court-1")).toMatchObject({ monthlyPrice1m: 700_000, monthlyPrice3m: 1_950_000, monthlyPrice6m: 3_750_000, monthlyPrice12m: 7_200_000 });
    expect(bySlug("table-tennis-table-1")).toMatchObject({ monthlyPrice1m: 450_000, monthlyPrice3m: 1_250_000, monthlyPrice6m: 2_400_000, monthlyPrice12m: 4_500_000 });
  });

  it("applies a new catalogue revision once to an existing database, by slug, and keeps later admin edits", async () => {
    const slug = "pickleball-court-1";
    const [before] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, CATALOGUE_SETTING));
    try {
      // A database set up before the rate card: old demo prices, no monthly plans, revision 1.
      await db.update(courts).set({ price1h: 60_000, price2h: 120_000, monthlyPrice1m: null, monthlyPrice3m: null, monthlyPrice6m: null, monthlyPrice12m: null }).where(eq(courts.slug, slug));
      await db.update(settings).set({ value: { revision: 1 } }).where(eq(settings.key, CATALOGUE_SETTING));
      expect(await upgradeCatalogue(db)).toMatch(new RegExp(`catalogue revision ${CATALOGUE_REVISION}`));
      let [c] = await db.select().from(courts).where(eq(courts.slug, slug));
      expect([c!.price1h, c!.price2h, c!.monthlyPrice1m, c!.monthlyPrice12m]).toEqual([40_000, 70_000, 550_000, 5_000_000]);

      // An admin changes the price afterwards: the next deploy leaves it alone.
      await db.update(courts).set({ price1h: 45_000 }).where(eq(courts.slug, slug));
      expect(await upgradeCatalogue(db)).toBeNull();
      [c] = await db.select().from(courts).where(eq(courts.slug, slug));
      expect(c!.price1h).toBe(45_000);
    } finally {
      const original = COURTS.find((x) => x.slug === slug)!;
      await db.update(courts).set({ price1h: original.price1h, price2h: original.price2h }).where(eq(courts.slug, slug));
      if (before) await db.update(settings).set({ value: before.value }).where(eq(settings.key, CATALOGUE_SETTING));
    }
  });

  it("revision 3 (Table Tennis) updates only the Table Tennis entries of a revision-2 database", async () => {
    const [before] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, CATALOGUE_SETTING));
    const [sportBefore] = await db.select().from(sports).where(eq(sports.slug, "table-tennis"));
    try {
      // A database on the rate card (revision 2): Table Tennis still "coming soon", and an
      // admin has changed a badminton price and the table's price since.
      await db.update(sports).set({ tagline: "Coming soon." }).where(eq(sports.slug, "table-tennis"));
      await db.update(courts).set({ price1h: 55_000 }).where(eq(courts.slug, "badminton-court-1"));
      await db.update(courts).set({ price1h: 1 }).where(eq(courts.slug, "table-tennis-table-1"));
      await db.update(settings).set({ value: { revision: 2 } }).where(eq(settings.key, CATALOGUE_SETTING));

      // Revision 3 changes Table Tennis; revisions 4 and 5 only set Badminton Court 1's longer packages.
      expect(await upgradeCatalogue(db)).toMatch(/catalogue revision 5 \(rate-card prices for 2 courts\)/);
      const [sport] = await db.select().from(sports).where(eq(sports.slug, "table-tennis"));
      expect(sport!.tagline).toBe(SPORTS.find((s) => s.slug === "table-tennis")!.tagline);
      const [badminton] = await db.select().from(courts).where(eq(courts.slug, "badminton-court-1"));
      expect(badminton!.price1h).toBe(55_000); // the admin's edit is kept
      // ₹450 per hour from 2 hours: 3 slots ₹1,350, 4 slots ₹1,800, … 24 slots ₹10,800.
      expect(badminton!.longerPrices).toEqual(Array.from({ length: 22 }, (_, i) => (i + 3) * 45_000));
      const [table] = await db.select().from(courts).where(eq(courts.slug, "table-tennis-table-1"));
      expect([table!.price1h, table!.price2h]).toEqual(RATES["table-tennis-table-1"]);
    } finally {
      const c1 = COURTS.find((x) => x.slug === "badminton-court-1")!;
      const tt = COURTS.find((x) => x.slug === "table-tennis-table-1")!;
      await db.update(courts).set({ price1h: c1.price1h }).where(eq(courts.slug, "badminton-court-1"));
      await db.update(courts).set({ price1h: tt.price1h }).where(eq(courts.slug, "table-tennis-table-1"));
      if (sportBefore) await db.update(sports).set({ tagline: sportBefore.tagline }).where(eq(sports.slug, "table-tennis"));
      if (before) await db.update(settings).set({ value: before.value }).where(eq(settings.key, CATALOGUE_SETTING));
    }
  });
});

describe("rate card — prices computed by the server", () => {
  it("charges each court's exact one-hour price, morning or evening", async () => {
    for (const [slug, [oneHour]] of BOOKABLE_RATES) {
      expect((await hold(slug, 8 * H)).total).toBe(oneHour);
      expect((await hold(slug, 19 * H)).total).toBe(oneHour); // formerly a peak hour: no surcharge
    }
  });

  it("charges the same hourly rate for every hour: 2 hours cost twice the hourly rate", async () => {
    for (const [slug, [oneHour]] of BOOKABLE_RATES) {
      const b = await hold(slug, 10 * H, 120);
      expect(b.total).toBe(oneHour * 2);
      expect(b.subtotal).toBe(oneHour * 2);
      expect(b.discount).toBe(0);
      const evening = await hold(slug, 17 * H, 180); // 5–8 PM
      expect(evening.total).toBe(oneHour * 3);
    }
  });

  it("shows the same price in availability as the hold charges", async () => {
    for (const duration of [60, 120] as const) {
      const a = await getAvailability({ date: DAY, duration });
      for (const c of a.courts) {
        const expected = RATES[c.courtSlug]![0] * (duration / 60);
        expect(new Set(c.slots.map((s) => s.price))).toEqual(new Set([expected]));
      }
    }
  });

  it("creates the Razorpay order for the server's amount", async () => {
    const booking = await hold("basketball-court-1", 18 * H, 120);
    const checkout = await startCheckout(booking);
    expect(checkout.amount).toBe(140_000); // 2 × ₹700
  });

  it("uses a price an admin sets for new bookings; existing bookings keep what they were charged", async () => {
    const id = await courtId("badminton-court-2");
    const earlier = await hold("badminton-court-2", 9 * H);
    const [court] = await db.select().from(courts).where(eq(courts.id, id));
    const patch = {
      description: court!.description,
      surface: court!.surface,
      status: court!.status,
      price1h: 45_000,
      monthlyPrice1m: court!.monthlyPrice1m,
      monthlyPrice3m: court!.monthlyPrice3m,
      monthlyPrice6m: court!.monthlyPrice6m,
      monthlyPrice12m: court!.monthlyPrice12m,
    };
    try {
      await updateCourt(id, patch, null as unknown as string);
      expect((await hold("badminton-court-2", 11 * H)).total).toBe(45_000);
      expect((await hold("badminton-court-2", 12 * H, 120)).total).toBe(90_000); // 2 × the new ₹450 rate
      const [kept] = await db.select().from(bookings).where(eq(bookings.id, earlier.id));
      expect(kept!.total).toBe(40_000);
      await expectRejected(updateCourt(id, { ...patch, price1h: 0 }, null as unknown as string), "INVALID_INPUT");
    } finally {
      await updateCourt(id, { ...patch, price1h: 40_000 }, null as unknown as string);
      // The legacy package columns are never touched by a price edit.
      const [after] = await db.select().from(courts).where(eq(courts.id, id));
      expect([after!.price2h, after!.longerPrices]).toEqual([court!.price2h, court!.longerPrices]);
    }
  });
});

describe("booking rules enforced by the backend", () => {
  it("creates a valid one-hour hold with a server-computed price and an expiry", async () => {
    const b = await hold("pickleball-court-1", 10 * H);
    expect(b.status).toBe("PENDING");
    expect(b.endMinute).toBe(11 * H);
    expect(b.total).toBe(40_000); // ₹400 for one hour
    const minutes = (b.holdExpiresAt!.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThanOrEqual(10);
  });

  it("creates a valid two-hour hold that occupies both hours at twice the hourly rate", async () => {
    const b = await hold("pickleball-court-1", 16 * H, 120);
    expect([b.startMinute, b.endMinute]).toEqual([16 * H, 18 * H]);
    expect(b.total).toBe(80_000); // 2 × ₹400
    expect(await slotState("pickleball-court-1", 16 * H)).toBe("HELD");
    expect(await slotState("pickleball-court-1", 17 * H)).toBe("HELD");
  });

  it("has no unconfirmed badminton closure: both courts are bookable from 5 to 7 PM", async () => {
    expect((await hold("badminton-court-1", 17 * H)).status).toBe("PENDING");
    expect((await hold("badminton-court-1", 18 * H)).status).toBe("PENDING");
    expect((await hold("badminton-court-2", 16 * H, 120)).status).toBe("PENDING"); // 4–6 PM
    expect((await hold("badminton-court-2", 18 * H, 120)).status).toBe("PENDING"); // 6–8 PM
  });

  it("keeps pickleball and basketball bookable from 5 to 7 PM", async () => {
    expect((await hold("pickleball-court-1", 17 * H)).status).toBe("PENDING");
    expect((await hold("pickleball-court-1", 18 * H)).status).toBe("PENDING");
    expect((await hold("basketball-court-1", 17 * H, 120)).status).toBe("PENDING");
  });

  it("opens at 6 AM and closes at midnight: 6–7 AM, 11 PM–12 AM and 10 PM–12 AM are bookable", async () => {
    const a = await getAvailability({ date: DAY, duration: 60, courtSlug: "badminton-court-1" });
    expect(a.courts[0]!.slots[0]!.startMinute).toBe(6 * H);
    expect(a.courts[0]!.slots.at(-1)!.endMinute).toBe(24 * H);
    expect(a.courts[0]!.slots).toHaveLength(18);
    const two = await getAvailability({ date: DAY, duration: 120, courtSlug: "badminton-court-1" });
    expect(two.courts[0]!.slots.at(-1)!.startMinute).toBe(22 * H);

    expect((await hold("badminton-court-1", 6 * H)).endMinute).toBe(7 * H);
    expect((await hold("badminton-court-1", 23 * H)).endMinute).toBe(24 * H);
    expect((await hold("badminton-court-2", 22 * H, 120)).endMinute).toBe(24 * H);
  });

  it("rejects bookings outside 6 AM – 12 AM, misaligned or of other lengths", async () => {
    await expectRejected(hold("basketball-court-1", 23 * H, 120), "RULE_VIOLATION"); // would end 1 AM
    await expectRejected(hold("basketball-court-1", 5 * H), "RULE_VIOLATION");
    await expectRejected(hold("basketball-court-1", 24 * H), "RULE_VIOLATION");
    await expectRejected(hold("basketball-court-1", 9 * H + 30), "RULE_VIOLATION");
    await expectRejected(hold("basketball-court-1", 9 * H, 90), "RULE_VIOLATION");
    await expectRejected(hold("basketball-court-1", 22 * H, 180), "RULE_VIOLATION"); // 3 slots from 10 PM would end 1 AM
    await expectRejected(hold("basketball-court-1", 9 * H, 0), "RULE_VIOLATION");
    expect((await hold("basketball-court-1", 21 * H)).endMinute).toBe(22 * H); // 9–10 PM is fine
  });

  it("a 1–3 PM booking blocks a 2 PM start; the next booking can start at 3 PM", async () => {
    await hold("pickleball-court-1", 13 * H, 120);
    expect(await slotState("pickleball-court-1", 14 * H)).toBe("HELD");
    await expectRejected(hold("pickleball-court-1", 14 * H), "SLOT_UNAVAILABLE");
    await expectRejected(hold("pickleball-court-1", 12 * H, 120), "SLOT_UNAVAILABLE"); // 12–2 PM overlaps
    expect((await hold("pickleball-court-1", 15 * H, 120)).startMinute).toBe(15 * H);
    expect((await hold("pickleball-court-1", 12 * H)).endMinute).toBe(13 * H);
  });

  it("refuses bookings on a coming-soon court, keeps the other court bookable, and keeps its records", async () => {
    const err = await expectRejected(hold("pickleball-court-2", 10 * H), "SLOT_UNAVAILABLE");
    expect(err.message).toMatch(/coming soon/);
    await expectRejected(hold("pickleball-court-2", 10 * H, 120), "SLOT_UNAVAILABLE");
    expect((await hold("pickleball-court-1", 10 * H)).status).toBe("PENDING");
    const [row] = await db.select().from(courts).where(eq(courts.slug, "pickleball-court-2"));
    expect(row).toMatchObject({ name: "Pickleball Court 2", price1h: 40_000 }); // still in the database
  });

  it("rejects a court that doesn't belong to the requested sport", async () => {
    await expectRejected(hold("badminton-court-1", 10 * H, 60, DAY, "pickleball"), "RULE_VIOLATION");
    expect((await hold("badminton-court-1", 10 * H, 60, DAY, "badminton")).status).toBe("PENDING");
  });

  it("rejects past dates and dates beyond the booking window", async () => {
    await expectRejected(hold("pickleball-court-1", 10 * H, 60, addDays(todayInTz(), -1)), "RULE_VIOLATION");
    await expectRejected(hold("pickleball-court-1", 10 * H, 60, addDays(todayInTz(), 400)), "RULE_VIOLATION");
  });

  it("rejects overlapping bookings on the same court but allows other courts", async () => {
    await hold("badminton-court-1", 19 * H, 120); // 7–9 PM
    await expectRejected(hold("badminton-court-1", 20 * H), "SLOT_UNAVAILABLE"); // 8–9 PM
    await expectRejected(hold("badminton-court-1", 19 * H), "SLOT_UNAVAILABLE");
    expect((await hold("badminton-court-2", 19 * H)).status).toBe("PENDING"); // other court, same time
    expect((await hold("badminton-court-1", 21 * H)).status).toBe("PENDING"); // after it
  });

  it("the database itself enforces the booking hours, durations and alignment (trigger)", async () => {
    const id = await courtId("badminton-court-1");
    const [court] = await db.select().from(courts).where(eq(courts.id, id));
    let n = 0;
    const insert = (startMinute: number, endMinute: number) =>
      db
        .insert(bookings)
        .values({ code: `SP-TRG${String(++n).padStart(3, "0")}`, sportId: court!.sportId, courtId: id, customerName: "x", customerPhone: "x", date: DAY, endDate: DAY, startMinute, endMinute, subtotal: 0, total: 0, status: "CONFIRMED" })
        .then(
          () => null,
          (e: unknown) => String((e as Error)?.cause ?? e),
        );
    expect(await insert(17 * H, 18 * H)).toBeNull(); // no badminton closure in the database either
    expect(await insert(6 * H, 7 * H)).toBeNull(); // 6 AM opening
    expect(await insert(22 * H, 24 * H)).toBeNull(); // 10 PM – midnight
    expect(await insert(5 * H, 6 * H)).toMatch(/outside the booking hours/);
    expect(await insert(23 * H, 25 * H)).toMatch(/outside the booking hours|whole number of hours/);
    expect(await insert(9 * H + 30, 10 * H + 30)).toMatch(/start on the hour/);
    expect(await insert(10 * H, 11 * H + 30)).toMatch(/whole number of hours/);
    expect(await insert(10 * H, 13 * H)).toBeNull(); // 3 consecutive slots
    expect(await insert(13 * H, 17 * H)).toBeNull(); // 4 consecutive slots
  });

  it("follows the booking hours setting in the app and the database alike", async () => {
    try {
      await patchBookingSettings({ openMinute: 7 * H, closeMinute: 22 * H });
      const a = await getAvailability({ date: DAY, duration: 60, courtSlug: "basketball-court-1" });
      expect(a.courts[0]!.slots[0]!.startMinute).toBe(7 * H);
      expect(a.courts[0]!.slots.at(-1)!.endMinute).toBe(22 * H);
      await expectRejected(hold("basketball-court-1", 6 * H), "RULE_VIOLATION");
      await expectRejected(hold("basketball-court-1", 22 * H), "RULE_VIOLATION");
      expect((await hold("basketball-court-1", 7 * H)).status).toBe("PENDING");
      expect((await hold("basketball-court-1", 20 * H, 120)).endMinute).toBe(22 * H);

      // Invalid stored hours fall back to 6 AM – 12 AM on both sides.
      await patchBookingSettings({ openMinute: 7 * H + 30 });
      expect((await hold("pickleball-court-1", 6 * H)).status).toBe("PENDING");
      expect((await hold("pickleball-court-1", 23 * H)).endMinute).toBe(24 * H);
      await expectRejected(hold("pickleball-court-1", 5 * H), "RULE_VIOLATION");

      // The admin service refuses invalid hours and reports bookings outside new ones.
      await expectRejected(updateBookingHours({ openMinute: 9 * H, closeMinute: 9 * H }, null as unknown as string), "INVALID_INPUT");
      const result = await updateBookingHours({ openMinute: 8 * H, closeMinute: 20 * H }, null as unknown as string);
      expect(result.hours).toEqual({ openMinute: 8 * H, closeMinute: 20 * H });
      await expectRejected(hold("badminton-court-2", 7 * H), "RULE_VIOLATION");
    } finally {
      await resetBookingHours();
    }
    expect((await hold("badminton-court-2", 7 * H)).status).toBe("PENDING");
  });
});

describe("concurrency", () => {
  it("lets exactly one of many simultaneous requests for a slot win", async () => {
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => hold("basketball-court-1", 19 * H)));
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(11);
    for (const r of lost) expect((r.reason as DomainError).code).toBe("SLOT_UNAVAILABLE");
  });

  it("never double-books overlapping one- and two-hour requests", async () => {
    const reqs = [hold("pickleball-court-1", 19 * H, 120), hold("pickleball-court-1", 20 * H), hold("pickleball-court-1", 19 * H), hold("pickleball-court-1", 20 * H, 120)];
    await Promise.allSettled(reqs);
    const rows = await db.select().from(bookings).where(eq(bookings.courtId, await courtId("pickleball-court-1")));
    for (const a of rows) for (const b of rows) if (a.id !== b.id) expect(a.startMinute < b.endMinute && b.startMinute < a.endMinute).toBe(false);
  });
});

describe("holds", () => {
  it("expired holds stop blocking the slot", async () => {
    const first = await hold("pickleball-court-1", 12 * H);
    await db.update(bookings).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(bookings.id, first.id));
    expect(await slotState("pickleball-court-1", 12 * H)).toBe("AVAILABLE");
    const second = await hold("pickleball-court-1", 12 * H);
    expect(second.status).toBe("PENDING");
    const [old] = await db.select().from(bookings).where(eq(bookings.id, first.id));
    expect(old!.status).toBe("EXPIRED");
  });

  it("the scheduled job expires stale holds", async () => {
    const b = await hold("pickleball-court-1", 13 * H);
    await db.update(bookings).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(bookings.id, b.id));
    expect(await expireStaleHolds(db)).toBe(1);
  });

  it("a released hold frees the slot immediately", async () => {
    const b = await hold("pickleball-court-1", 14 * H);
    await releaseHold(b.code);
    expect(await slotState("pickleball-court-1", 14 * H)).toBe("AVAILABLE");
  });
});

describe("Razorpay payments", () => {
  it("confirms a booking only after the payment is verified, and locks the slot", async () => {
    const { booking, checkout, paid } = await holdAndPay("badminton-court-2", 19 * H, 120);
    expect(checkout.amount).toBe(booking.total);
    expect(checkout.keyId).toBe("rzp_test_IntegrationKey");
    expect(JSON.stringify(checkout)).not.toContain("integration_key_secret");

    const [before] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(before!.status).toBe("PAYMENT_INITIATED");

    const result = await verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });
    expect(result.status).toBe("CONFIRMED");
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, booking.id));
    expect(p!.status).toBe("PAID");
    expect(p!.providerPaymentId).toBe(paid.paymentId);
    expect(await slotState("badminton-court-2", 19 * H)).toBe("BOOKED");
    expect(await slotState("badminton-court-2", 20 * H)).toBe("BOOKED");
    expect(await slotState("badminton-court-1", 19 * H)).toBe("AVAILABLE");
  });

  it("is idempotent across the browser callback and duplicate webhooks", async () => {
    const { booking, checkout, paid } = await holdAndPay("pickleball-court-1", 9 * H);
    await verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });
    expect(await recordCapture({ orderId: checkout.orderId, paymentId: paid.paymentId, amount: booking.total })).toBe("duplicate");
    expect(await recordCapture({ orderId: checkout.orderId, paymentId: paid.paymentId, amount: booking.total })).toBe("duplicate");
    await verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });
    const rows = await db.select().from(payments).where(eq(payments.bookingId, booking.id));
    expect(rows.filter((r) => r.status === "PAID")).toHaveLength(1);
    const [b] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(b!.status).toBe("CONFIRMED");
  });

  it("rejects a forged signature and doesn't confirm", async () => {
    const { booking, checkout, paid } = await holdAndPay("pickleball-court-1", 10 * H);
    await expectRejected(verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: checkoutSignature(checkout.orderId, paid.paymentId, "wrong-secret") }), "PAYMENT_FAILED");
    const [b] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(b!.status).toBe("PAYMENT_INITIATED");
  });

  it("rejects a payment whose amount doesn't match the booking", async () => {
    const booking = await hold("pickleball-court-1", 11 * H);
    const checkout = await startCheckout(booking);
    const paid = await fakePay(FAKE, checkout.orderId, "captured", 100); // ₹1 instead of ₹400
    await expectRejected(verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature }), "PAYMENT_FAILED");
    const [b] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(b!.status).not.toBe("CONFIRMED");
  });

  it("captures an authorized payment before confirming", async () => {
    const { booking, checkout, paid } = await holdAndPay("basketball-court-1", 8 * H, 60, "authorized");
    const result = await verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });
    expect(result.status).toBe("CONFIRMED");
    const state = (await (await fetch(`${FAKE}/__test/state`)).json()) as { payments: { id: string; status: string }[] };
    expect(state.payments.find((p) => p.id === paid.paymentId)!.status).toBe("captured");
  });

  it("a failed payment never confirms, and the slot is released when the hold ends", async () => {
    const booking = await hold("pickleball-court-1", 9 * H);
    const checkout = await startCheckout(booking);
    await fakePay(FAKE, checkout.orderId, "failed");
    await recordFailure(checkout.orderId, "Your card was declined.");
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, booking.id));
    expect(p!.status).toBe("FAILED");
    const [b] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(b!.status).toBe("PAYMENT_INITIATED");
    await db.update(bookings).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(bookings.id, booking.id));
    await expireStaleHolds(db);
    expect(await slotState("pickleball-court-1", 9 * H)).toBe("AVAILABLE");
  });

  it("refunds a payment that arrives after the hold expired and the slot was taken", async () => {
    const late = await hold("basketball-court-1", 12 * H);
    const checkout = await startCheckout(late);
    await db.update(bookings).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(bookings.id, late.id));
    const someoneElse = await hold("basketball-court-1", 12 * H); // takes the slot
    const paid = await fakePay(FAKE, checkout.orderId);
    expect(await recordCapture({ orderId: checkout.orderId, paymentId: paid.paymentId, amount: late.total })).toBe("refunded");
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, late.id));
    expect(p!.refundStatus).toBe("processed");
    expect(p!.status).toBe("REFUNDED");
    const [lateRow] = await db.select().from(bookings).where(eq(bookings.id, late.id));
    expect(lateRow!.status).toBe("EXPIRED");
    const [other] = await db.select().from(bookings).where(eq(bookings.id, someoneElse.id));
    expect(other!.status).toBe("PENDING"); // untouched
  });

  it("re-activates a late payment when the slot is still free", async () => {
    const late = await hold("basketball-court-1", 13 * H);
    const checkout = await startCheckout(late);
    await db.update(bookings).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(bookings.id, late.id));
    await expireStaleHolds(db);
    const paid = await fakePay(FAKE, checkout.orderId);
    expect(await recordCapture({ orderId: checkout.orderId, paymentId: paid.paymentId, amount: late.total })).toBe("captured");
    const [b] = await db.select().from(bookings).where(eq(bookings.id, late.id));
    expect(b!.status).toBe("CONFIRMED");
  });

  it("reconciliation confirms a captured payment whose callback and webhook never arrived", async () => {
    const { booking, checkout } = await holdAndPay("basketball-court-1", 14 * H);
    await db.update(payments).set({ createdAt: new Date(Date.now() - 5 * 60_000) }).where(eq(payments.providerOrderId, checkout.orderId));
    const result = await reconcilePayments();
    expect(result.confirmed).toBe(1);
    const [b] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(b!.status).toBe("CONFIRMED");
  });

  it("releases the hold if the Razorpay order can't be created", async () => {
    await fetch(`${FAKE}/__test/fail-next-order`, { method: "POST" });
    const booking = await hold("basketball-court-1", 15 * H);
    await expectRejected(startCheckout(booking), "PAYMENT_FAILED");
  });
});

describe("checkout closed or failed — the server asks Razorpay before releasing anything", () => {
  it("customer closes checkout without paying: status 'unpaid', the hold is released, the slot is free", async () => {
    const booking = await hold("badminton-court-1", 7 * H);
    await startCheckout(booking);
    expect(await checkBookingPayment(booking.code)).toMatchObject({ status: "PAYMENT_INITIATED", payment: "unpaid" });
    expect(await releaseUnpaidHold(booking.code)).toEqual({ released: true, payment: "unpaid" });
    expect((await db.select().from(bookings).where(eq(bookings.id, booking.id)))[0]!.status).toBe("EXPIRED");
    expect(await slotState("badminton-court-1", 7 * H)).toBe("AVAILABLE");
  });

  it("payment succeeded but the browser callback never arrived: closing checkout confirms it instead of releasing", async () => {
    const { booking } = await holdAndPay("badminton-court-1", 8 * H);
    expect(await releaseUnpaidHold(booking.code)).toEqual({ released: false, payment: "paid" });
    const [b] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(b!.status).toBe("CONFIRMED");
    expect(await slotState("badminton-court-1", 8 * H)).toBe("BOOKED");
    // Asking again (or a late webhook) changes nothing and never charges twice.
    expect(await checkBookingPayment(booking.code)).toMatchObject({ status: "CONFIRMED", payment: "paid" });
    expect(await db.select().from(payments).where(eq(payments.bookingId, booking.id))).toHaveLength(1);
  });

  it("an authorized (not yet captured) payment is captured and confirmed by the status check", async () => {
    const { booking } = await holdAndPay("badminton-court-1", 9 * H, 60, "authorized");
    expect(await checkBookingPayment(booking.code)).toMatchObject({ status: "CONFIRMED", payment: "paid" });
  });

  it("a payment still processing (e.g. UPI awaiting approval) keeps the hold and isn't released", async () => {
    const booking = await hold("badminton-court-1", 10 * H);
    const checkout = await startCheckout(booking);
    await fakePay(FAKE, checkout.orderId, "created");
    expect(await checkBookingPayment(booking.code)).toMatchObject({ status: "PAYMENT_INITIATED", payment: "processing" });
    expect(await releaseUnpaidHold(booking.code)).toEqual({ released: false, payment: "processing" });
    expect(await slotState("badminton-court-1", 10 * H)).toBe("HELD");
  });

  it("failed UPI/card attempts: unpaid, the customer can retry on the same order and then pay", async () => {
    const booking = await hold("badminton-court-1", 11 * H);
    const checkout = await startCheckout(booking);
    await fakePay(FAKE, checkout.orderId, "failed");
    await recordFailure(checkout.orderId, "BAD_REQUEST_ERROR/card_declined: Your card was declined.");
    expect(await checkBookingPayment(booking.code)).toMatchObject({ payment: "unpaid" });
    // Retry: same order (no second order, no second payment row), then a successful payment.
    const again = await resumeCheckout(booking.code);
    expect(again.orderId).toBe(checkout.orderId);
    expect(again.amount).toBe(booking.total);
    await fakePay(FAKE, again.orderId, "captured");
    expect(await checkBookingPayment(booking.code)).toMatchObject({ status: "CONFIRMED", payment: "paid" });
    expect(await db.select().from(payments).where(eq(payments.bookingId, booking.id))).toHaveLength(1);
    // A paid booking can't be paid again.
    await expectRejected(resumeCheckout(booking.code), "CONFLICT");
  });

  it("an expired or released booking reports 'ended' and is never released twice", async () => {
    const booking = await hold("badminton-court-1", 12 * H);
    await startCheckout(booking);
    await releaseHold(booking.code);
    expect(await checkBookingPayment(booking.code)).toMatchObject({ status: "EXPIRED", payment: "ended" });
    expect(await releaseUnpaidHold(booking.code)).toEqual({ released: false, payment: "ended" });
  });
});

describe("admin", () => {
  const SYSTEM = null as unknown as string;
  const razorpayRefunds = async () => ((await (await fetch(`${FAKE}/__test/state`)).json()) as { refunds: unknown[] }).refunds.length;
  async function paidBooking(slug: string, start: number, duration = 60) {
    const { booking, checkout, paid } = await holdAndPay(slug, start, duration);
    await verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });
    return { booking, paymentId: paid.paymentId };
  }
  const cash = (o: Partial<Parameters<typeof cancelPaidBooking>[1]> = {}) => ({ reason: "Court maintenance", amount: 40_000, status: "PENDING" as const, refundedOn: null, notes: null, actorId: SYSTEM, ...o });

  it("cancelling a paid booking records a pending cash refund, frees the slot and never calls Razorpay", async () => {
    const before = await razorpayRefunds();
    const { booking, paymentId } = await paidBooking("pickleball-court-1", 19 * H);
    expect(await slotState("pickleball-court-1", 19 * H)).toBe("BOOKED");

    await cancelPaidBooking(booking.id, cash({ notes: "Customer will collect on Friday" }));

    const [b] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(b).toMatchObject({ status: "CANCELLED", cancelReason: "Court maintenance" }); // kept for the records
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, booking.id));
    expect([p!.status, p!.refundStatus, p!.refundedAmount, p!.providerPaymentId]).toEqual(["PAID", null, 0, paymentId]); // original payment intact
    const [r] = await db.select().from(cashRefunds).where(eq(cashRefunds.bookingId, booking.id));
    expect(r).toMatchObject({ amount: 40_000, method: "CASH", status: "PENDING", refundedOn: null, originalAmount: 40_000, originalPaymentReference: paymentId, paymentId: p!.id, notes: "Customer will collect on Friday" });
    expect(await razorpayRefunds()).toBe(before);

    // The slot is free again and another customer can book it.
    expect(await slotState("pickleball-court-1", 19 * H)).toBe("AVAILABLE");
    expect((await hold("pickleball-court-1", 19 * H)).status).toBe("PENDING");
  });

  it("records a partial cash refund handed over straight away, and refuses bad amounts and dates", async () => {
    const { booking } = await paidBooking("basketball-court-1", 9 * H, 120); // ₹1,400
    const today = todayInTz();
    await expectRejected(cancelPaidBooking(booking.id, cash({ amount: 140_100 })), "INVALID_INPUT"); // more than paid
    await expectRejected(cancelPaidBooking(booking.id, cash({ amount: 0 })), "INVALID_INPUT");
    await expectRejected(cancelPaidBooking(booking.id, cash({ status: "COMPLETED", refundedOn: null })), "INVALID_INPUT");
    await expectRejected(cancelPaidBooking(booking.id, cash({ status: "COMPLETED", refundedOn: addDays(today, 1) })), "INVALID_INPUT"); // future
    expect((await db.select().from(bookings).where(eq(bookings.id, booking.id)))[0]!.status).toBe("CONFIRMED"); // nothing changed

    await cancelPaidBooking(booking.id, cash({ amount: 100_000, status: "COMPLETED", refundedOn: today }));
    const [r] = await db.select().from(cashRefunds).where(eq(cashRefunds.bookingId, booking.id));
    expect(r).toMatchObject({ amount: 100_000, status: "COMPLETED", refundedOn: today, originalAmount: 140_000 });
    expect(r!.completedAt).toBeInstanceOf(Date);
    // Already cancelled: a second cancellation or a second refund record is refused.
    await expectRejected(cancelPaidBooking(booking.id, cash()), "CONFLICT");
    await expectRejected(recordCashRefund(booking.id, cash()), "CONFLICT");
    await expectRejected(completeCashRefund(booking.id, { refundedOn: today, notes: null, actorId: SYSTEM }), "CONFLICT");
  });

  it("marks a pending cash refund as handed over once, and blocks a Razorpay refund on top of it", async () => {
    const before = await razorpayRefunds();
    const { booking } = await paidBooking("badminton-court-2", 18 * H);
    await cancelPaidBooking(booking.id, cash());
    const today = todayInTz();
    await expectRejected(completeCashRefund(booking.id, { refundedOn: addDays(today, 2), notes: null, actorId: SYSTEM }), "INVALID_INPUT");
    await completeCashRefund(booking.id, { refundedOn: today, notes: "Handed over at the desk", actorId: SYSTEM });
    const [r] = await db.select().from(cashRefunds).where(eq(cashRefunds.bookingId, booking.id));
    expect(r).toMatchObject({ status: "COMPLETED", refundedOn: today, notes: "Handed over at the desk" });
    await expectRejected(completeCashRefund(booking.id, { refundedOn: today, notes: null, actorId: SYSTEM }), "CONFLICT");
    await expectRejected(refundCancelledBooking(booking.id, { reason: "Oops", actorId: SYSTEM }), "CONFLICT");
    expect(await razorpayRefunds()).toBe(before);
    const events = await db.select().from(bookingEvents).where(eq(bookingEvents.bookingId, booking.id));
    expect(events.map((e) => e.note).filter(Boolean).join(" | ")).toMatch(/cash refund of ₹400 pending.*Cash refund of ₹400 handed over/);
  });

  it("the ordinary cancel only cancels unpaid holds; paid bookings are refused", async () => {
    const { booking } = await paidBooking("pickleball-court-1", 20 * H);
    await expectRejected(cancelBooking(booking.id, { reason: "Customer request", actorId: SYSTEM }), "FORBIDDEN");
    expect((await db.select().from(bookings).where(eq(bookings.id, booking.id)))[0]!.status).toBe("CONFIRMED");

    const unpaid = await hold("pickleball-court-1", 21 * H);
    await cancelBooking(unpaid.id, { reason: "Customer request", actorId: SYSTEM });
    expect((await db.select().from(bookings).where(eq(bookings.id, unpaid.id)))[0]!.status).toBe("CANCELLED");
    expect(await slotState("pickleball-court-1", 21 * H)).toBe("AVAILABLE");
    // Unpaid bookings have nothing to refund.
    await expectRejected(cancelPaidBooking(unpaid.id, cash()), "CONFLICT");
  });

  it("a paid booking cancelled earlier without a refund can get its cash refund recorded", async () => {
    const { booking } = await paidBooking("table-tennis-table-1", 9 * H);
    // A cancellation from before cash refunds existed: cancelled, payment untouched.
    await db.update(bookings).set({ status: "CANCELLED", cancelledAt: new Date() }).where(eq(bookings.id, booking.id));
    await recordCashRefund(booking.id, cash({ reason: "Cancelled earlier" }));
    const [r] = await db.select().from(cashRefunds).where(eq(cashRefunds.bookingId, booking.id));
    expect(r).toMatchObject({ status: "PENDING", amount: 40_000, reason: "Cancelled earlier" });
  });

  it("a Razorpay refund of a booking that is no longer active (and has no cash refund) still works, pending until processed", async () => {
    await fetch(`${FAKE}/__test/refund-mode`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "pending" }) });
    try {
      const { booking } = await paidBooking("pickleball-court-1", 19 * H);
      await expectRejected(refundCancelledBooking(booking.id, { reason: "Still active", actorId: SYSTEM }), "CONFLICT");
      await db.update(bookings).set({ status: "CANCELLED", cancelledAt: new Date() }).where(eq(bookings.id, booking.id));
      await refundCancelledBooking(booking.id, { reason: "Late payment", actorId: SYSTEM });
      let [p] = await db.select().from(payments).where(eq(payments.bookingId, booking.id));
      expect([p!.status, p!.refundStatus]).toEqual(["PAID", "pending"]);
      await fetch(`${FAKE}/__test/process-refunds`, { method: "POST" });
      expect((await reconcilePayments()).refundsUpdated).toBe(1);
      [p] = await db.select().from(payments).where(eq(payments.bookingId, booking.id));
      expect([p!.status, p!.refundStatus]).toEqual(["REFUNDED", "processed"]);
    } finally {
      await fetch(`${FAKE}/__test/refund-mode`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "processed" }) });
    }
  });

  it("can't block a slot that has a booking, and blocks stop new bookings", async () => {
    await hold("badminton-court-1", 9 * H);
    await expectRejected(
      createBlock({ courtId: await courtId("badminton-court-1"), type: "MAINTENANCE", startDate: DAY, endDate: DAY, startMinute: 8 * H, endMinute: 10 * H, reason: "Repairs" }, null as unknown as string),
      "CONFLICT",
    );
    await createBlock({ courtId: await courtId("badminton-court-1"), type: "BLOCKED", startDate: DAY, endDate: DAY, startMinute: 11 * H, endMinute: 13 * H, reason: "Private event" }, null as unknown as string);
    expect(await slotState("badminton-court-1", 12 * H)).toBe("BLOCKED");
    await expectRejected(hold("badminton-court-1", 12 * H), "SLOT_UNAVAILABLE");
    expect((await hold("badminton-court-2", 12 * H)).status).toBe("PENDING"); // other court unaffected
  });
});
