import { describe, expect, it } from "vitest";
import { buildReceipt, istParts, receiptBookingType, receiptFileName, type ReceiptSource } from "./receipt";

const paidAt = new Date("2026-12-16T09:35:00Z"); // 3:05 PM IST

function source(over: Partial<ReceiptSource["booking"]> = {}, payment: Partial<ReceiptSource["payment"]> = {}): ReceiptSource {
  return {
    booking: {
      code: "SP-7K3D9Q",
      kind: "HOURLY",
      planMonths: null,
      date: "2026-12-20",
      endDate: "2026-12-20",
      startMinute: 7 * 60,
      endMinute: 8 * 60,
      subtotal: 50_000,
      discount: 0,
      total: 50_000,
      offerName: null,
      offerDiscountBps: null,
      customerName: "Asha Patil",
      customerEmail: "asha@example.com",
      customerPhone: "+919876543210",
      ...over,
    },
    courtName: "Badminton Court 1",
    sportName: "Badminton",
    payment: { receiptNumber: "RCP-ABCD2345", amount: over.total ?? 50_000, providerPaymentId: "pay_123", paidAt, ...payment },
  };
}

const row = (rows: [string, string][], label: string) => rows.find(([k]) => k === label)?.[1];

describe("buildReceipt", () => {
  it("one-hour booking: times, duration, amount, payment details", () => {
    const r = buildReceipt(source());
    expect(r).toMatchObject({
      receiptNumber: "RCP-ABCD2345",
      bookingCode: "SP-7K3D9Q",
      issuedOn: "16 Dec 2026",
      paidDate: "Wednesday, 16 December 2026",
      paidTime: "3:05 PM IST",
      paymentId: "pay_123",
      paymentStatus: "PAID / SUCCESSFUL",
      paymentMethod: "Online – Razorpay",
      bookingType: "Hourly",
      customer: { name: "Asha Patil", email: "asha@example.com", phone: "+919876543210" },
    });
    expect(row(r.bookingRows, "Booking date")).toBe("Sunday, 20 December 2026");
    expect(row(r.bookingRows, "Start time")).toBe("7:00 AM");
    expect(row(r.bookingRows, "End time")).toBe("8:00 AM");
    expect(row(r.bookingRows, "Number of hours")).toBe("1 slot (1 hour)");
    expect(row(r.bookingRows, "Total booking duration")).toBe("1 hour");
    expect(r.amountRows).toEqual([
      ["Base booking amount", "₹500.00"],
      ["Applicable discount", "₹0.00"],
      ["Offer applied", "None"],
      ["Final amount paid", "₹500.00"],
    ]);
  });

  it("multiple consecutive hours", () => {
    const r = buildReceipt(source({ startMinute: 18 * 60, endMinute: 21 * 60, subtotal: 135_000, total: 135_000 }));
    expect(row(r.bookingRows, "Start time")).toBe("6:00 PM");
    expect(row(r.bookingRows, "End time")).toBe("9:00 PM");
    expect(row(r.bookingRows, "Number of hours")).toBe("3 slots (3 hours)");
    expect(row(r.bookingRows, "Total booking duration")).toBe("3 hours");
    expect(r.amounts.paid).toBe(135_000);
  });

  it("a booking ending at midnight", () => {
    const r = buildReceipt(source({ startMinute: 22 * 60, endMinute: 1440 }));
    expect(row(r.bookingRows, "End time")).toBe("12:00 AM");
  });

  it("offer discount: base, discount, offer name and the captured amount", () => {
    const r = buildReceipt(source({ startMinute: 7 * 60, endMinute: 9 * 60, subtotal: 90_000, discount: 18_000, total: 72_000, offerName: "Winter Smash", offerDiscountBps: 2000 }));
    expect(r.amountRows).toEqual([
      ["Base booking amount", "₹900.00"],
      ["Applicable discount", "-₹180.00"],
      ["Offer applied", "Winter Smash (20% OFF)"],
      ["Final amount paid", "₹720.00"],
    ]);
  });

  it("the amount paid comes from the verified payment, not the booking", () => {
    const r = buildReceipt(source({ total: 50_000 }, { amount: 49_900 }));
    expect(r.amounts.paid).toBe(49_900);
  });

  it.each([
    [1, "2027-01-01", "2027-01-31", "Monthly", "1 month", 26],
    [3, "2027-01-01", "2027-03-31", "Long-term", "3 months", 77],
    [6, "2027-01-01", "2027-06-30", "Long-term", "6 months", 155],
    [12, "2027-01-01", "2027-12-31", "Long-term", "12 months", 313],
  ])("%i-month plan: period, daily time, playing days", (months, date, endDate, type, duration, days) => {
    const r = buildReceipt(source({ kind: "MONTHLY", planMonths: months, date, endDate, startMinute: 6 * 60, endMinute: 7 * 60, subtotal: 700_000, total: 700_000 }));
    expect(r.monthly).toBe(true);
    expect(r.bookingType).toBe(type);
    expect(row(r.bookingRows, "Selected plan")).toBe(`${months}-month rental plan (Monday to Saturday)`);
    expect(row(r.bookingRows, "Rental start date")).toMatch(/1 January 2027$/);
    expect(row(r.bookingRows, "Rental end date")).toContain(endDate.endsWith("31") ? "31" : "30");
    expect(row(r.bookingRows, "Daily booking time")).toBe("6:00 – 7:00 AM");
    expect(row(r.bookingRows, "Total playing days")).toBe(`${days} days`);
    expect(row(r.bookingRows, "Total hours booked")).toBe(`${days} hours (1 hour × ${days} days)`);
    expect(row(r.bookingRows, "Total booking duration")).toBe(duration);
  });

  it("refuses a payment that isn't completed", () => {
    expect(() => buildReceipt(source({}, { paidAt: null }))).toThrow();
    expect(() => buildReceipt(source({}, { providerPaymentId: null }))).toThrow();
  });
});

describe("receipt helpers", () => {
  it("converts instants to IST", () => {
    expect(istParts(new Date("2026-12-31T18:45:00Z"))).toEqual({ date: "2027-01-01", minute: 15 });
  });
  it("labels booking types", () => {
    expect(receiptBookingType({ kind: "HOURLY", planMonths: null })).toBe("Hourly");
    expect(receiptBookingType({ kind: "MONTHLY", planMonths: 1 })).toBe("Monthly");
    expect(receiptBookingType({ kind: "MONTHLY", planMonths: 12 })).toBe("Long-term");
  });
  it("makes safe file names", () => {
    expect(receiptFileName("RCP-ABCD2345")).toBe("On-The-Sol-Receipt-RCP-ABCD2345.pdf");
    expect(receiptFileName('RCP-"/x')).toBe("On-The-Sol-Receipt-RCP-x.pdf");
  });
});
