import { describe, expect, it } from "vitest";
import { bestOffer, discountAmount, offerForSlots, formatPercent, offerApplies, offerStatus, parsePercent, quotePrice, type OfferRule } from "./offers";

const offer = (o: Partial<OfferRule> = {}): OfferRule => ({
  id: o.id ?? "o1",
  name: o.name ?? "Summer Special",
  discountBps: 2000,
  validFrom: "2026-12-15",
  validUntil: "2026-12-31",
  scope: "ALL",
  sportId: null,
  courtId: null,
  isActive: true,
  archivedAt: null,
  ...o,
});
const target = { date: "2026-12-20", sportId: "badminton", courtId: "court-1" };

describe("offer validity — by booking date (Asia/Kolkata calendar dates)", () => {
  it("applies only from its first day through its last day, inclusive", () => {
    expect(offerApplies(offer(), { ...target, date: "2026-12-14" })).toBe(false); // before it starts
    expect(offerApplies(offer(), { ...target, date: "2026-12-15" })).toBe(true);
    expect(offerApplies(offer(), { ...target, date: "2026-12-31" })).toBe(true);
    expect(offerApplies(offer(), { ...target, date: "2027-01-01" })).toBe(false); // after it ends
  });

  it("inactive and archived offers never apply", () => {
    expect(offerApplies(offer({ isActive: false }), target)).toBe(false);
    expect(offerApplies(offer({ archivedAt: new Date() }), target)).toBe(false);
  });

  it("respects sport and court applicability", () => {
    expect(offerApplies(offer({ scope: "SPORT", sportId: "badminton" }), target)).toBe(true);
    expect(offerApplies(offer({ scope: "SPORT", sportId: "pickleball" }), target)).toBe(false);
    expect(offerApplies(offer({ scope: "COURT", courtId: "court-1" }), target)).toBe(true);
    expect(offerApplies(offer({ scope: "COURT", courtId: "court-2" }), target)).toBe(false);
  });

  it("reports status relative to today", () => {
    expect(offerStatus(offer(), "2026-12-14")).toBe("SCHEDULED");
    expect(offerStatus(offer(), "2026-12-15")).toBe("ACTIVE");
    expect(offerStatus(offer(), "2027-01-01")).toBe("EXPIRED");
    expect(offerStatus(offer({ isActive: false }), "2026-12-20")).toBe("INACTIVE");
    expect(offerStatus(offer({ archivedAt: "2026-12-01T00:00:00Z" }), "2026-12-20")).toBe("ARCHIVED");
  });
});

describe("one offer per booking: the highest discount", () => {
  it("picks the highest eligible discount and never stacks", () => {
    const offers = [
      offer({ id: "a", name: "Summer Special", discountBps: 2000 }),
      offer({ id: "b", name: "Badminton Week", discountBps: 2500, scope: "SPORT", sportId: "badminton" }),
      offer({ id: "c", name: "Court 2 Promo", discountBps: 4000, scope: "COURT", courtId: "court-2" }),
      offer({ id: "d", name: "Old", discountBps: 5000, validUntil: "2026-12-16" }),
    ];
    expect(bestOffer(offers, target)?.id).toBe("b");
    expect(bestOffer(offers, { ...target, sportId: "pickleball", courtId: "court-9" })?.id).toBe("a");
    expect(bestOffer(offers, { ...target, date: "2026-12-16" })?.id).toBe("d");
    expect(bestOffer(offers, { ...target, date: "2027-02-01" })).toBeNull();
    const q = quotePrice(145_000, bestOffer(offers, target));
    expect(q.discount).toBe(Math.round(145_000 * 0.25)); // 25% only — not 20% + 25%
  });

  it("breaks ties deterministically (narrower scope first)", () => {
    const offers = [offer({ id: "x", discountBps: 1500 }), offer({ id: "y", discountBps: 1500, scope: "COURT", courtId: "court-1", name: "Court deal" })];
    expect(bestOffer(offers, target)?.id).toBe("y");
  });
});

describe("discount maths", () => {
  it("3 slots ₹1,450 with 20% off: −₹290, ₹1,160 payable", () => {
    expect(quotePrice(145_000, offer())).toEqual({ subtotal: 145_000, discount: 29_000, total: 116_000, offer: { id: "o1", name: "Summer Special", discountBps: 2000 } });
  });

  it("needs 2 or more slots booked together: a 1-hour slot gets no offer", () => {
    expect(offerForSlots(offer(), 1)).toBeNull();
    expect(offerForSlots(offer(), 2)?.id).toBe("o1");
    expect(quotePrice(50_000, offerForSlots(offer(), 1))).toEqual({ subtotal: 50_000, discount: 0, total: 50_000, offer: null });
    expect(quotePrice(90_000, offerForSlots(offer(), 2)).discount).toBe(18_000);
  });

  it("handles different percentages and rounds to the nearest paisa", () => {
    expect(discountAmount(50_000, 500)).toBe(2_500); // 5%
    expect(discountAmount(90_000, 1000)).toBe(9_000); // 10%
    expect(discountAmount(70_000, 1250)).toBe(8_750); // 12.5%
    expect(discountAmount(33_333, 1500)).toBe(5_000); // 4999.95 → 5000
  });

  it("never leaves less than ₹1 to pay and ignores out-of-range discounts", () => {
    expect(discountAmount(100, 5000)).toBe(0);
    expect(discountAmount(150, 9000)).toBe(50);
    expect(quotePrice(50_000, null)).toEqual({ subtotal: 50_000, discount: 0, total: 50_000, offer: null });
  });
});

describe("percent parsing and formatting", () => {
  it("accepts 0.01–90 with up to two decimals", () => {
    expect(parsePercent("20")).toBe(2000);
    expect(parsePercent("12.5")).toBe(1250);
    expect(parsePercent("7.25%")).toBe(725);
    expect(parsePercent("90")).toBe(9000);
    for (const bad of ["0", "0.00", "-5", "91", "100", "abc", "12.345", ""]) expect(parsePercent(bad)).toBeNull();
  });

  it("formats basis points", () => {
    expect([2000, 1250, 725, 5].map(formatPercent)).toEqual(["20%", "12.5%", "7.25%", "0.05%"]);
  });
});
