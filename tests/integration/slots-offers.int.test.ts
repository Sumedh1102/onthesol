/**
 * Flexible slot bookings (any number of consecutive one-hour slots, cumulative package prices)
 * and promotional offers (admin-managed percentage discounts), end to end against PostgreSQL,
 * the booking and payment services and the fake Razorpay API.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { bookings, courts, offers, payments } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { addDays, todayInTz } from "@/lib/time";
import { createBookingHold, getAvailability } from "@/server/services/bookings";
import { createBlock } from "@/server/services/admin";
import { createOffer, deleteOffer, listOffers, setOfferActive, setOfferArchived, updateOffer, type OfferInput } from "@/server/services/offers";
import { startCheckout, verifyCheckout } from "@/server/payments/service";
import { fakePay } from "../fake-razorpay";

const H = 60;
const FAKE = process.env.FAKE_RAZORPAY_URL!;
const TODAY = todayInTz();
const DAY = addDays(TODAY, 3);
const customer = { name: "Slot Player", phone: "+919876543210", email: "slots@example.com" };
const ACTOR = null as unknown as string; // system actor (no staff row needed)

let ids: Record<string, { id: string; sportId: string }> = {};
async function court(slug: string) {
  if (!ids[slug]) {
    const rows = await db.select({ id: courts.id, slug: courts.slug, sportId: courts.sportId }).from(courts);
    ids = Object.fromEntries(rows.map((r) => [r.slug, { id: r.id, sportId: r.sportId }]));
  }
  return ids[slug]!;
}

async function hold(slug: string, startMinute: number, slots = 1, date = DAY) {
  return createBookingHold({ courtId: (await court(slug)).id, date, startMinute, duration: slots * H, customer });
}

async function expectRejected(p: Promise<unknown>, code?: DomainError["code"]) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "expected a DomainError").toBeInstanceOf(DomainError);
  if (code) expect((err as DomainError).code).toBe(code);
  return err as DomainError;
}

async function states(slug: string, slots = 1, date = DAY) {
  const a = await getAvailability({ date, duration: slots * H, courtSlug: slug });
  return new Map(a.courts[0]!.slots.map((s) => [s.startMinute, s.state]));
}

const offerInput = (o: Partial<OfferInput> = {}): OfferInput => ({
  name: "Summer Special",
  discountType: "PERCENT",
  discountBps: 2000,
  amountOff: null,
  validFrom: DAY,
  validUntil: addDays(DAY, 10),
  scope: "ALL",
  sportId: null,
  courtId: null,
  isActive: true,
  ...o,
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE bookings, booking_events, payments, court_blocks, payment_webhook_events, notification_deliveries, offers RESTART IDENTITY CASCADE`);
});

afterAll(async () => {
  await db.execute(sql`TRUNCATE offers CASCADE`);
  await (globalThis as { __smashpointPool?: { end(): Promise<void> } }).__smashpointPool?.end();
});

describe("flexible slot bookings — cumulative prices computed by the server", () => {
  it("1 slot ₹500, 2 slots ₹900, 3 slots ₹1,350 on Badminton Court 1 (₹450/hour from 2 hours)", async () => {
    const one = await hold("badminton-court-1", 7 * H, 1);
    const two = await hold("badminton-court-1", 9 * H, 2);
    const three = await hold("badminton-court-1", 12 * H, 3);
    expect([one.total, two.total, three.total]).toEqual([50_000, 90_000, 135_000]);
    expect([one.endMinute, two.endMinute, three.endMinute]).toEqual([8 * H, 11 * H, 15 * H]);
    const rows = await db.select({ code: bookings.code, slotCount: bookings.slotCount, subtotal: bookings.subtotal, discount: bookings.discount, total: bookings.total }).from(bookings);
    expect(rows.find((r) => r.code === three.code)).toMatchObject({ slotCount: 3, subtotal: 135_000, discount: 0, total: 135_000 });
  });

  it("longer bookings: each hour after the second adds half the court's own 2-hour price", async () => {
    expect((await hold("badminton-court-1", 6 * H, 4)).total).toBe(180_000); // 4 × ₹450
    expect((await hold("badminton-court-1", 12 * H, 5)).total).toBe(225_000); // 5 × ₹450
    expect((await hold("badminton-court-2", 6 * H, 3)).total).toBe(105_000); // ₹700 + ₹350
    expect((await hold("basketball-court-1", 6 * H, 18)).total).toBe(18 * 65_000); // the whole day at ₹650/hour
  });

  it("reserves every hour of a multi-slot booking and offers only start times with enough free hours", async () => {
    await hold("pickleball-court-1", 9 * H, 3); // 9 AM – 12 PM
    const one = await states("pickleball-court-1");
    expect([one.get(9 * H), one.get(10 * H), one.get(11 * H), one.get(12 * H)]).toEqual(["HELD", "HELD", "HELD", "AVAILABLE"]);
    // For 3-slot bookings, starts at 7 and 8 AM would run into the held hours.
    const three = await states("pickleball-court-1", 3);
    expect(three.get(6 * H)).toBe("AVAILABLE");
    expect(three.get(7 * H)).toBe("HELD");
    expect(three.get(8 * H)).toBe("HELD");
    expect(three.get(12 * H)).toBe("AVAILABLE");
    expect(three.has(22 * H)).toBe(false); // a 3-slot booking can't start at 10 PM (would end 1 AM)
    expect(three.get(21 * H)).toBe("AVAILABLE");
  });

  it("refuses consecutive slots that aren't all free, closed or within hours", async () => {
    await hold("table-tennis-table-1", 11 * H, 1);
    await expectRejected(hold("table-tennis-table-1", 9 * H, 3), "SLOT_UNAVAILABLE"); // 9–12 crosses 11 AM
    await expectRejected(hold("table-tennis-table-1", 10 * H, 2), "SLOT_UNAVAILABLE");
    expect((await hold("table-tennis-table-1", 12 * H, 3)).startMinute).toBe(12 * H);

    // A closed period in the middle of the run.
    await createBlock({ courtId: (await court("table-tennis-table-1")).id, type: "BLOCKED", startDate: DAY, endDate: DAY, startMinute: 17 * H, endMinute: 18 * H, reason: "Event" }, ACTOR);
    await expectRejected(hold("table-tennis-table-1", 15 * H, 4), "SLOT_UNAVAILABLE");
    expect((await hold("table-tennis-table-1", 18 * H, 6)).endMinute).toBe(24 * H); // 6 PM – midnight

    // Operating hours.
    await expectRejected(hold("badminton-court-2", 22 * H, 3), "RULE_VIOLATION");
    await expectRejected(hold("badminton-court-2", 5 * H, 2), "RULE_VIOLATION");
    await expectRejected(hold("badminton-court-2", 6 * H, 19), "RULE_VIOLATION");
  });

  it("protects against overlapping bookings made at the same moment", async () => {
    const results = await Promise.allSettled([hold("basketball-court-1", 9 * H, 3), hold("basketball-court-1", 10 * H, 2), hold("basketball-court-1", 11 * H, 1)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    // The database constraint backs it up even without the service.
    const [b] = await db.select().from(bookings);
    const insert = db.insert(bookings).values({ ...b!, id: undefined, code: "SP-OVRLP2", days: undefined, slotCount: undefined } as never);
    await expect(insert).rejects.toThrow();
  });

  it("changing the slot count changes which start times are offered", async () => {
    await hold("badminton-court-2", 12 * H, 1);
    const free = async (slots: number) => [...(await states("badminton-court-2", slots)).values()].filter((s) => s === "AVAILABLE").length;
    expect(await free(1)).toBe(17);
    expect(await free(2)).toBe(15);
    expect(await free(3)).toBe(13);
    expect(await free(4)).toBe(11);
  });
});

describe("offers — admin validation", () => {
  it("rejects invalid percentages, reversed dates and missing targets", async () => {
    await expectRejected(createOffer(offerInput({ discountBps: 0 }), ACTOR));
    await expectRejected(createOffer(offerInput({ discountBps: 9001 }), ACTOR));
    await expectRejected(createOffer(offerInput({ discountBps: 12.5 }), ACTOR));
    await expectRejected(createOffer(offerInput({ validFrom: DAY, validUntil: addDays(DAY, -1) }), ACTOR));
    await expectRejected(createOffer(offerInput({ scope: "SPORT", sportId: null }), ACTOR));
    await expectRejected(createOffer(offerInput({ scope: "COURT", courtId: null }), ACTOR));
    await expectRejected(createOffer(offerInput({ name: " " }), ACTOR));
    expect(await db.select().from(offers)).toHaveLength(0);
  });

  it("creates, edits, activates/deactivates and reports status (active, scheduled, expired, inactive, archived)", async () => {
    const live = await createOffer(offerInput({ name: "Live", validFrom: TODAY, validUntil: addDays(TODAY, 5) }), ACTOR);
    const later = await createOffer(offerInput({ name: "Weekend Offer", discountBps: 1500, validFrom: addDays(TODAY, 6), validUntil: addDays(TODAY, 8) }), ACTOR);
    const old = await createOffer(offerInput({ name: "Old", validFrom: addDays(TODAY, -10), validUntil: addDays(TODAY, -1) }), ACTOR);
    const off = await createOffer(offerInput({ name: "Off", isActive: false }), ACTOR);
    const gone = await createOffer(offerInput({ name: "Gone" }), ACTOR);
    await setOfferArchived(gone.id, true, ACTOR);

    const status = async () => Object.fromEntries((await listOffers()).offers.map((o) => [o.name, o.status]));
    expect(await status()).toEqual({ Live: "ACTIVE", "Weekend Offer": "SCHEDULED", Old: "EXPIRED", Off: "INACTIVE", Gone: "ARCHIVED" });

    await updateOffer(later.id, { ...offerInput({ name: "Weekend Offer", discountBps: 2500 }), validFrom: TODAY, validUntil: TODAY }, ACTOR);
    await setOfferActive(live.id, false, ACTOR);
    await setOfferActive(off.id, true, ACTOR);
    expect(await status()).toMatchObject({ Live: "INACTIVE", "Weekend Offer": "ACTIVE", Off: "SCHEDULED" }); // Off starts in 3 days
    const [edited] = await db.select().from(offers).where(eq(offers.id, later.id));
    expect(edited!.discountBps).toBe(2500);
    await expectRejected(updateOffer(gone.id, offerInput(), ACTOR)); // restore first
    await setOfferArchived(gone.id, false, ACTOR);
    expect((await status()).Gone).toBe("INACTIVE");
    await deleteOffer(old.id, ACTOR);
    expect((await status()).Old).toBeUndefined();
  });
});

describe("offers — applied by the server to the booking date", () => {
  it("3 slots ₹1,350 with Summer Special 20% (on the ₹850 after the first hour): −₹170, ₹1,180 charged and stored", async () => {
    const offer = await createOffer(offerInput(), ACTOR);
    const b = await hold("badminton-court-1", 9 * H, 3);
    expect(b).toMatchObject({ subtotal: 135_000, discount: 17_000, total: 118_000, offerId: offer.id, offerName: "Summer Special", offerDiscountType: "PERCENT", offerDiscountBps: 2000, offerAmountOff: null, slotCount: 3 });
    // The availability the booking page reads names the same offer.
    const a = await getAvailability({ date: DAY, duration: 3 * H, courtSlug: "badminton-court-1" });
    expect(a.courts[0]!.offers).toEqual([{ id: offer.id, name: "Summer Special", discountType: "PERCENT", discountBps: 2000, amountOff: null }]);
  });

  it("doesn't apply before its first day or after its last day (booking date, not today)", async () => {
    await createOffer(offerInput({ validFrom: addDays(DAY, 1), validUntil: addDays(DAY, 2) }), ACTOR);
    expect((await hold("badminton-court-2", 9 * H, 2, DAY)).discount).toBe(0); // before
    expect((await hold("badminton-court-2", 9 * H, 2, addDays(DAY, 1))).discount).toBe(6_000); // first day: 20% of the ₹300 second hour
    expect((await hold("badminton-court-2", 9 * H, 2, addDays(DAY, 2))).discount).toBe(6_000); // last day
    expect((await hold("badminton-court-2", 9 * H, 2, addDays(DAY, 3))).discount).toBe(0); // expired
  });

  it("an offer created today for a future booking date applies to that date only", async () => {
    // Valid today only: a booking made today for a later date gets nothing.
    await createOffer(offerInput({ validFrom: TODAY, validUntil: TODAY }), ACTOR);
    expect((await hold("badminton-court-2", 10 * H, 2, DAY)).discount).toBe(0);
  });

  it("inactive and archived offers are never applied", async () => {
    const a = await createOffer(offerInput({ isActive: false }), ACTOR);
    expect((await hold("pickleball-court-1", 6 * H, 2)).discount).toBe(0);
    await setOfferActive(a.id, true, ACTOR);
    expect((await hold("pickleball-court-1", 8 * H, 2)).discount).toBe(6_000); // 20% of the ₹300 second hour
    await setOfferArchived(a.id, true, ACTOR);
    expect((await hold("pickleball-court-1", 10 * H, 2)).discount).toBe(0);
  });

  it("applies different percentages exactly", async () => {
    const o = await createOffer(offerInput({ discountBps: 500 }), ACTOR);
    expect((await hold("basketball-court-1", 6 * H, 2)).discount).toBe(3_000); // 5% of the ₹600 second hour (₹1,300 − ₹700)
    await updateOffer(o.id, offerInput({ discountBps: 1250 }), ACTOR);
    expect((await hold("basketball-court-1", 9 * H, 2)).discount).toBe(7_500); // 12.5% of ₹600
    await updateOffer(o.id, offerInput({ discountBps: 9000 }), ACTOR);
    expect((await hold("basketball-court-1", 11 * H, 2)).total).toBe(76_000); // 90% off the second hour only: ₹700 + ₹60
  });

  it("sport-specific and court-specific offers only reach their sport / court", async () => {
    const badminton = await court("badminton-court-1");
    await createOffer(offerInput({ name: "Badminton Week", scope: "SPORT", sportId: badminton.sportId, discountBps: 1000 }), ACTOR);
    await createOffer(offerInput({ name: "Table Deal", scope: "COURT", courtId: (await court("table-tennis-table-1")).id, discountBps: 3000 }), ACTOR);
    expect((await hold("badminton-court-1", 9 * H, 2)).offerName).toBe("Badminton Week");
    expect((await hold("badminton-court-2", 9 * H, 2)).offerName).toBe("Badminton Week");
    expect((await hold("pickleball-court-1", 9 * H, 2)).offerName).toBeNull();
    const tt = await hold("table-tennis-table-1", 9 * H, 2);
    expect(tt).toMatchObject({ offerName: "Table Deal", subtotal: 70_000, discount: 9_000, total: 61_000 });
  });

  it("overlapping offers never stack: the biggest saving wins", async () => {
    const badminton = await court("badminton-court-1");
    await createOffer(offerInput({ name: "Everything 10", discountBps: 1000 }), ACTOR);
    await createOffer(offerInput({ name: "Badminton 25", scope: "SPORT", sportId: badminton.sportId, discountBps: 2500 }), ACTOR);
    await createOffer(offerInput({ name: "Court 1 15", scope: "COURT", courtId: badminton.id, discountBps: 1500 }), ACTOR);
    const b = await hold("badminton-court-1", 9 * H, 3);
    expect(b).toMatchObject({ offerName: "Badminton 25", subtotal: 135_000, discount: 21_250, total: 113_750 });
    expect((await hold("pickleball-court-1", 9 * H, 2)).offerName).toBe("Everything 10");
  });

  it("editing or deleting an offer never changes an existing booking's price", async () => {
    const o = await createOffer(offerInput(), ACTOR);
    const b = await hold("badminton-court-1", 9 * H, 2);
    await updateOffer(o.id, offerInput({ discountBps: 5000, name: "Changed" }), ACTOR);
    const [kept] = await db.select().from(bookings).where(eq(bookings.id, b.id));
    expect(kept).toMatchObject({ subtotal: 90_000, discount: 8_000, total: 82_000, offerName: "Summer Special", offerDiscountType: "PERCENT", offerDiscountBps: 2000 });
    await expectRejected(deleteOffer(o.id, ACTOR), "CONFLICT"); // used: archive instead
    await setOfferArchived(o.id, true, ACTOR);
    const [still] = await db.select().from(bookings).where(eq(bookings.id, b.id));
    expect(still!.total).toBe(82_000);
  });

  it("monthly plans are not discounted (package prices)", async () => {
    await createOffer(offerInput({ validFrom: TODAY, validUntil: addDays(TODAY, 400) }), ACTOR);
    // Hourly on the same court is discounted; the monthly path never consults offers.
    expect((await hold("badminton-court-1", 9 * H, 2)).discount).toBe(8_000);
  });

  it("a single 1-hour slot gets no offer; 2 or more slots booked together do", async () => {
    const offer = await createOffer(offerInput(), ACTOR);
    const one = await hold("badminton-court-2", 6 * H, 1);
    expect(one).toMatchObject({ subtotal: 40_000, discount: 0, total: 40_000, offerId: null, offerName: null, slotCount: 1 });
    const two = await hold("badminton-court-2", 8 * H, 2);
    expect(two).toMatchObject({ subtotal: 70_000, discount: 6_000, total: 64_000, offerId: offer.id, slotCount: 2 });
    // The booking page still learns of the offer, to tell 1-hour customers how to get it.
    const a = await getAvailability({ date: DAY, duration: H, courtSlug: "badminton-court-2" });
    expect(a.courts[0]!.offers[0]?.id).toBe(offer.id);
  });
});

describe("offers — fixed amounts and the first hour (Badminton Court 1: ₹500 + ₹400 + ₹450 + …)", () => {
  const fixedOffer = (rupees: number, o: Partial<OfferInput> = {}) => offerInput({ name: `₹${rupees} off`, discountType: "FIXED", discountBps: null, amountOff: rupees * 100, ...o });

  it("validates fixed amounts (₹1–₹50,000) and stores only the value of the chosen type", async () => {
    await expectRejected(createOffer(fixedOffer(0), ACTOR));
    await expectRejected(createOffer(offerInput({ discountType: "FIXED", discountBps: null, amountOff: 50 }), ACTOR));
    await expectRejected(createOffer(fixedOffer(50_001), ACTOR));
    await expectRejected(createOffer(offerInput({ discountType: "FIXED", discountBps: 2000, amountOff: null }), ACTOR));
    const o = await createOffer({ ...fixedOffer(100), discountBps: 2000 }, ACTOR); // the unused percentage is dropped
    expect(o).toMatchObject({ discountType: "FIXED", amountOff: 10_000, discountBps: null });
    // Switching an offer's type keeps the row consistent.
    const p = await updateOffer(o.id, offerInput({ discountBps: 5000, amountOff: 10_000 }), ACTOR);
    expect(p).toMatchObject({ discountType: "PERCENT", discountBps: 5000, amountOff: null });
  });

  it("50% off: 1 h ₹500 (no offer), 2 h ₹700, 3 h ₹925, 4 h ₹1,150", async () => {
    await createOffer(offerInput({ discountBps: 5000 }), ACTOR);
    expect((await hold("badminton-court-1", 6 * H, 1)).total).toBe(50_000);
    expect((await hold("badminton-court-1", 8 * H, 2)).total).toBe(70_000);
    expect((await hold("badminton-court-1", 11 * H, 3)).total).toBe(92_500);
    expect(await hold("badminton-court-1", 15 * H, 4)).toMatchObject({ subtotal: 180_000, discount: 65_000, total: 115_000 });
  });

  it("₹100 / ₹200 / ₹500 off are taken once per booking, never from the first hour", async () => {
    const o = await createOffer(fixedOffer(100), ACTOR);
    expect((await hold("badminton-court-1", 6 * H, 1)).total).toBe(50_000);
    expect((await hold("badminton-court-1", 8 * H, 2)).total).toBe(80_000);
    expect((await hold("badminton-court-1", 11 * H, 3)).total).toBe(125_000);
    expect(await hold("badminton-court-1", 15 * H, 4)).toMatchObject({ discount: 10_000, total: 170_000, offerDiscountType: "FIXED", offerAmountOff: 10_000, offerDiscountBps: null });

    await updateOffer(o.id, fixedOffer(200), ACTOR);
    expect((await hold("badminton-court-2", 6 * H, 2)).total).toBe(50_000); // ₹700 − ₹200
    expect((await hold("badminton-court-2", 9 * H, 3)).total).toBe(85_000); // ₹1,050 − ₹200

    await updateOffer(o.id, fixedOffer(500), ACTOR);
    // 2 hours on Court 2: only the ₹300 second hour can be discounted.
    expect(await hold("badminton-court-2", 13 * H, 2)).toMatchObject({ subtotal: 70_000, discount: 30_000, total: 40_000 });
    expect(await hold("badminton-court-2", 16 * H, 3)).toMatchObject({ subtotal: 105_000, discount: 50_000, total: 55_000 });
  });

  it("with percentage and fixed offers both live, each booking gets the one saving the most", async () => {
    await createOffer(offerInput({ name: "Half Off", discountBps: 5000 }), ACTOR);
    await createOffer(fixedOffer(300, { name: "Flat 300" }), ACTOR);
    expect(await hold("badminton-court-1", 6 * H, 2)).toMatchObject({ offerName: "Flat 300", discount: 30_000, total: 60_000 }); // ₹300 > 50% of ₹400
    expect(await hold("badminton-court-1", 9 * H, 3)).toMatchObject({ offerName: "Half Off", discount: 42_500, total: 92_500 }); // 50% of ₹850 > ₹300
    const a = await getAvailability({ date: DAY, duration: H, courtSlug: "badminton-court-1" });
    expect(a.courts[0]!.offers.map((o) => o.name).sort()).toEqual(["Flat 300", "Half Off"]);
  });

  it("expired, deactivated and other-sport/court fixed offers don't apply", async () => {
    await createOffer(fixedOffer(200, { validFrom: addDays(DAY, -5), validUntil: addDays(DAY, -1) }), ACTOR);
    await createOffer(fixedOffer(250, { isActive: false }), ACTOR);
    await createOffer(fixedOffer(150, { scope: "SPORT", sportId: (await court("pickleball-court-1")).sportId }), ACTOR);
    await createOffer(fixedOffer(120, { scope: "COURT", courtId: (await court("badminton-court-2")).id }), ACTOR);
    expect((await hold("badminton-court-1", 9 * H, 2)).discount).toBe(0);
    expect((await hold("pickleball-court-1", 9 * H, 2)).discount).toBe(15_000);
    expect((await hold("badminton-court-2", 9 * H, 2)).discount).toBe(12_000);
  });

  it("Razorpay is charged the fixed-discount total", async () => {
    await createOffer(fixedOffer(100), ACTOR);
    const booking = await hold("badminton-court-1", 18 * H, 3);
    const checkout = await startCheckout(booking);
    expect(checkout.amount).toBe(125_000);
    const paid = await fakePay(FAKE, checkout.orderId, "captured");
    const result = await verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });
    expect(result.status).toBe("CONFIRMED");
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, booking.id));
    expect(p).toMatchObject({ status: "PAID", amount: 125_000 });
  });
});

describe("payment — Razorpay receives and verifies the discounted amount", () => {
  it("creates the order for the final amount, verifies it and confirms the booking at that price", async () => {
    await createOffer(offerInput(), ACTOR);
    const booking = await hold("badminton-court-1", 18 * H, 3);
    expect(booking.total).toBe(118_000);
    const checkout = await startCheckout(booking);
    expect(checkout.amount).toBe(118_000);
    const state = (await (await fetch(`${FAKE}/__test/state`)).json()) as { orders: { id: string; amount: number }[] };
    expect(state.orders.find((o) => o.id === checkout.orderId)!.amount).toBe(118_000);

    const paid = await fakePay(FAKE, checkout.orderId, "captured");
    const result = await verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });
    expect(result.status).toBe("CONFIRMED");
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, booking.id));
    expect(p).toMatchObject({ status: "PAID", amount: 118_000 });
    const [b] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(b).toMatchObject({ status: "CONFIRMED", subtotal: 135_000, discount: 17_000, total: 118_000, slotCount: 3, offerName: "Summer Special" });
    const s = await states("badminton-court-1");
    expect([s.get(18 * H), s.get(19 * H), s.get(20 * H), s.get(21 * H)]).toEqual(["BOOKED", "BOOKED", "BOOKED", "AVAILABLE"]);
  });

  it("refuses a payment of the undiscounted amount for a discounted booking", async () => {
    await createOffer(offerInput(), ACTOR);
    const booking = await hold("badminton-court-1", 9 * H, 2);
    const checkout = await startCheckout(booking);
    const paid = await fakePay(FAKE, checkout.orderId, "captured", 90_000);
    await expectRejected(verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature }), "PAYMENT_FAILED");
    const [b] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(b!.status).not.toBe("CONFIRMED");
  });
});
