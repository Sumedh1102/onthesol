import { describe, expect, it } from "vitest";
import { priceForSlots } from "./booking/engine";
import {
  applicableOffers,
  eligibleAmount,
  formatPercent,
  offerApplies,
  offerDiscount,
  offerForSlots,
  offerSnapshotLabel,
  offerStatus,
  offerValueLabel,
  parsePercent,
  parseRupees,
  quoteBooking,
  type OfferRule,
  type OfferSummary,
} from "./offers";

const offer = (o: Partial<OfferRule> = {}): OfferRule => ({
  id: o.id ?? "o1",
  name: o.name ?? "Summer Special",
  discountType: "PERCENT",
  discountBps: 2000,
  amountOff: null,
  validFrom: "2026-12-15",
  validUntil: "2026-12-31",
  scope: "ALL",
  sportId: null,
  courtId: null,
  isActive: true,
  archivedAt: null,
  ...o,
});
const pct = (bps: number, id = `p${bps}`): OfferSummary => ({ id, name: `${bps / 100}% off`, discountType: "PERCENT", discountBps: bps, amountOff: null });
const fixed = (rupees: number, id = `f${rupees}`): OfferSummary => ({ id, name: `₹${rupees} off`, discountType: "FIXED", discountBps: null, amountOff: rupees * 100 });
const target = { date: "2026-12-20", sportId: "badminton", courtId: "court-1" };

// The confirmed rate card: first hour ₹500, second hour ₹400, every hour after ₹450.
const court = { price1h: 50_000, price2h: 90_000, longerPrices: Array.from({ length: 22 }, (_, i) => 90_000 + 45_000 * (i + 1)) };
const quote = (hours: number, offers: OfferSummary[]) => quoteBooking({ subtotal: priceForSlots(court, hours), firstHourPrice: court.price1h, slots: hours }, offers);
const rupees = (paise: number) => paise / 100;

describe("rate card", () => {
  it("₹500 + ₹400 + ₹450 + ₹450", () => {
    expect([1, 2, 3, 4].map((h) => rupees(priceForSlots(court, h)))).toEqual([500, 900, 1350, 1800]);
  });
});

describe("percentage discounts apply only from the 2nd hour onwards", () => {
  it("1 hour never gets an offer, with or without one active", () => {
    expect(quote(1, [])).toMatchObject({ subtotal: 50_000, discount: 0, total: 50_000, offer: null });
    expect(quote(1, [pct(5000), fixed(500)])).toMatchObject({ subtotal: 50_000, discount: 0, total: 50_000, offer: null });
  });

  it("50% off: 2 h ₹700, 3 h ₹925, 4 h ₹1,150", () => {
    expect(rupees(quote(2, [pct(5000)]).total)).toBe(700);
    expect(rupees(quote(3, [pct(5000)]).total)).toBe(925);
    expect(rupees(quote(4, [pct(5000)]).total)).toBe(1150);
    expect(quote(3, [pct(5000)])).toMatchObject({ subtotal: 135_000, discount: 42_500, total: 92_500, offer: { discountType: "PERCENT", discountBps: 5000, amountOff: null } });
  });

  it("rounds to the nearest paisa", () => {
    expect(offerDiscount(pct(1250), 90_000, 50_000)).toBe(5_000); // 12.5% of ₹400
    expect(offerDiscount(pct(333), 90_000, 50_000)).toBe(1_332); // 3.33% of ₹400 = ₹13.32
  });
});

describe("fixed-amount discounts: once per booking, from the 2nd hour onwards", () => {
  it("₹100 off: 2 h ₹800, 3 h ₹1,250, 4 h ₹1,700", () => {
    expect([2, 3, 4].map((h) => rupees(quote(h, [fixed(100)]).total))).toEqual([800, 1250, 1700]);
  });

  it("₹200 off: 2 h ₹700, 3 h ₹1,150, 4 h ₹1,600", () => {
    expect([2, 3, 4].map((h) => rupees(quote(h, [fixed(200)]).total))).toEqual([700, 1150, 1600]);
  });

  it("₹500 off never exceeds the hours after the first: 2 h only loses ₹400", () => {
    expect(quote(2, [fixed(500)])).toMatchObject({ discount: 40_000, total: 50_000 });
    expect([3, 4].map((h) => rupees(quote(h, [fixed(500)]).total))).toEqual([850, 1300]);
  });

  it("always leaves at least ₹1 to pay and never touches the first hour", () => {
    expect(offerDiscount(fixed(50_000), 200, 100)).toBe(100);
    expect(offerDiscount(fixed(100), 150, 100)).toBe(50);
    expect(offerDiscount(fixed(100), 100, 100)).toBe(0);
    expect(eligibleAmount(50_000, 50_000)).toBe(0);
  });
});

describe("one offer per booking: the biggest actual saving", () => {
  it("compares percentage and fixed offers on the booking itself", () => {
    const both = [pct(5000), fixed(300)];
    expect(quote(2, both).offer?.id).toBe("f300"); // ₹300 > 50% of ₹400
    expect(quote(3, both).offer?.id).toBe("p5000"); // 50% of ₹850 = ₹425 > ₹300
    expect(quote(3, both).discount).toBe(42_500); // never stacked
  });

  it("keeps the narrowest scope on a tie", () => {
    const offers = applicableOffers([offer({ id: "x", discountBps: 2500 }), offer({ id: "y", name: "Court deal", discountBps: 2500, scope: "COURT", courtId: "court-1" })], target);
    expect(offers.map((o) => o.id)).toEqual(["y", "x"]);
    expect(quote(2, offers).offer?.id).toBe("y");
  });

  it("filters by sport and court", () => {
    const offers = [
      offer({ id: "a", discountBps: 1000 }),
      offer({ id: "b", discountBps: 2500, scope: "SPORT", sportId: "badminton" }),
      offer({ id: "c", discountBps: 4000, scope: "COURT", courtId: "court-2" }),
      offer({ id: "d", discountType: "FIXED", discountBps: null, amountOff: 20_000, scope: "SPORT", sportId: "pickleball" }),
    ];
    expect(applicableOffers(offers, target).map((o) => o.id).sort()).toEqual(["a", "b"]);
    expect(quote(3, applicableOffers(offers, target)).offer?.id).toBe("b");
    expect(applicableOffers(offers, { ...target, sportId: "pickleball", courtId: "court-2" }).map((o) => o.id).sort()).toEqual(["a", "c", "d"]);
  });
});

describe("offer validity — by booking date (Asia/Kolkata calendar dates)", () => {
  it("applies only from its first day through its last day, inclusive", () => {
    expect(offerApplies(offer(), { ...target, date: "2026-12-14" })).toBe(false);
    expect(offerApplies(offer(), { ...target, date: "2026-12-15" })).toBe(true);
    expect(offerApplies(offer(), { ...target, date: "2026-12-31" })).toBe(true);
    expect(offerApplies(offer(), { ...target, date: "2027-01-01" })).toBe(false);
  });

  it("inactive, archived and invalid offers never apply — fixed ones included", () => {
    expect(offerApplies(offer({ isActive: false }), target)).toBe(false);
    expect(offerApplies(offer({ archivedAt: new Date() }), target)).toBe(false);
    expect(offerApplies(offer({ discountType: "FIXED", discountBps: null, amountOff: 10_000, isActive: false }), target)).toBe(false);
    expect(offerApplies(offer({ discountType: "FIXED", discountBps: null, amountOff: 10_000 }), target)).toBe(true);
    expect(offerApplies(offer({ discountType: "FIXED", discountBps: null, amountOff: 50 }), target)).toBe(false);
    expect(offerApplies(offer({ discountBps: 9500 }), target)).toBe(false);
  });

  it("reports status relative to today", () => {
    expect(offerStatus(offer(), "2026-12-14")).toBe("SCHEDULED");
    expect(offerStatus(offer(), "2026-12-15")).toBe("ACTIVE");
    expect(offerStatus(offer(), "2027-01-01")).toBe("EXPIRED");
    expect(offerStatus(offer({ isActive: false }), "2026-12-20")).toBe("INACTIVE");
    expect(offerStatus(offer({ archivedAt: "2026-12-01T00:00:00Z" }), "2026-12-20")).toBe("ARCHIVED");
  });

  it("needs 2 or more slots booked together", () => {
    expect(offerForSlots(offer(), 1)).toBeNull();
    expect(offerForSlots(offer(), 2)?.id).toBe("o1");
  });
});

describe("parsing and labels", () => {
  it("accepts percentages of 0.01–90 with up to two decimals", () => {
    expect(parsePercent("20")).toBe(2000);
    expect(parsePercent("12.5")).toBe(1250);
    expect(parsePercent("7.25%")).toBe(725);
    expect(parsePercent("90")).toBe(9000);
    for (const bad of ["0", "0.00", "-5", "91", "100", "abc", "12.345", ""]) expect(parsePercent(bad)).toBeNull();
  });

  it("accepts fixed amounts of ₹1–₹50,000", () => {
    expect(parseRupees("100")).toBe(10_000);
    expect(parseRupees("₹250")).toBe(25_000);
    expect(parseRupees("1,000")).toBe(100_000);
    expect(parseRupees("99.5")).toBe(9_950);
    expect(parseRupees("50000")).toBe(5_000_000);
    for (const bad of ["0", "0.50", "-5", "50001", "abc", "1.234", ""]) expect(parseRupees(bad)).toBeNull();
  });

  it("formats values and booking snapshots", () => {
    expect([2000, 1250, 725, 5].map(formatPercent)).toEqual(["20%", "12.5%", "7.25%", "0.05%"]);
    expect(offerValueLabel(pct(5000))).toBe("50% OFF");
    expect(offerValueLabel(fixed(200))).toBe("₹200 OFF");
    expect(offerSnapshotLabel({ offerName: "Launch", offerDiscountType: "FIXED", offerAmountOff: 10_000 })).toBe("Launch (₹100 OFF)");
    // Bookings from before fixed offers: a percentage snapshot without a type.
    expect(offerSnapshotLabel({ offerName: "Winter", offerDiscountBps: 2000 })).toBe("Winter (20% OFF)");
    expect(offerSnapshotLabel({ offerName: null })).toBe("Discount");
  });
});
