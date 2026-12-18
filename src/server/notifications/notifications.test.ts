import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { buildReceipt, type ReceiptSource } from "@/lib/receipt";
import { bookingRequestSchema, monthlyBookingRequestSchema } from "@/lib/validation";
import { pdfText, renderReceiptPdf } from "@/server/receipts/pdf";
import { DEFAULT_BOOKING_NOTIFICATION_EMAIL, bookingNotificationEmail, dedupeKey } from "./config";
import { customerReceiptEmail, escapeHtml, ownerNotificationEmail } from "./templates";

const paidAt = new Date("2026-12-16T09:35:00Z");

function source(over: Partial<ReceiptSource["booking"]> = {}): ReceiptSource {
  return {
    booking: {
      code: "SP-7K3D9Q",
      kind: "HOURLY",
      planMonths: null,
      date: "2026-12-20",
      endDate: "2026-12-20",
      startMinute: 7 * 60,
      endMinute: 9 * 60,
      subtotal: 90_000,
      discount: 18_000,
      total: 72_000,
      offerName: "Winter Smash",
      offerDiscountBps: 2000,
      customerName: "Asha <Patil>",
      customerEmail: "asha@example.com",
      customerPhone: "+919876543210",
      ...over,
    },
    courtName: "Badminton Court 1",
    sportName: "Badminton",
    payment: { receiptNumber: "RCP-ABCD2345", amount: over.total ?? 72_000, providerPaymentId: "pay_123", paidAt },
  };
}

describe("owner notification address", () => {
  it("defaults to the owner's address and honours BOOKING_NOTIFICATION_EMAIL", () => {
    expect(DEFAULT_BOOKING_NOTIFICATION_EMAIL).toBe("onthesol74@gmail.com");
    expect(bookingNotificationEmail({})).toBe("onthesol74@gmail.com");
    expect(bookingNotificationEmail({ BOOKING_NOTIFICATION_EMAIL: "  Owner@Example.com " })).toBe("owner@example.com");
    expect(bookingNotificationEmail({ BOOKING_NOTIFICATION_EMAIL: "nope" })).toBe("onthesol74@gmail.com");
  });
  it("keys deliveries by kind and payment", () => {
    expect(dedupeKey("CUSTOMER_RECEIPT", "p1")).toBe("CUSTOMER_RECEIPT:p1");
    expect(dedupeKey("OWNER_BOOKING_NOTIFICATION", "p1")).not.toBe(dedupeKey("CUSTOMER_RECEIPT", "p1"));
  });
});

describe("email templates", () => {
  const r = buildReceipt(source());

  it("customer email: subject, greeting, receipt facts, escaped HTML", () => {
    const e = customerReceiptEmail(r, { bookingUrl: "https://example.com/booking/SP-7K3D9Q?t=abc" });
    expect(e.subject).toBe("Booking Confirmed – On The Sol | SP-7K3D9Q");
    expect(e.text).toContain("Hello Asha <Patil>,");
    expect(e.text).toContain("Your payment has been successfully received, and your court booking at On The Sol Sports Academy has been confirmed.");
    expect(e.text).toContain("Please find your official payment receipt attached to this email.");
    expect(e.text).toContain("See you on the court.");
    expect(e.html).toContain("Hello Asha &lt;Patil&gt;,");
    expect(e.html).not.toContain("<Patil>");
    for (const fact of ["RCP-ABCD2345", "pay_123", "₹900.00", "-₹180.00", "Winter Smash (20% OFF)", "₹720.00", "7:00 AM", "9:00 AM"]) {
      expect(e.html).toContain(escapeHtml(fact));
      expect(e.text).toContain(fact);
    }
    expect(e.text).not.toContain("NEW COURT BOOKING");
  });

  it("owner email: subject, customer + booking + payment details, closing line", () => {
    const e = ownerNotificationEmail(r, { adminUrl: "https://example.com/admin/bookings/SP-7K3D9Q" });
    expect(e.subject).toBe("NEW BOOKING CONFIRMED – Asha <Patil> – On The Sol");
    expect(e.text).toContain("NEW COURT BOOKING CONFIRMED");
    expect(e.text).toContain("A new booking has been successfully completed on the On The Sol website.");
    for (const fact of ["asha@example.com", "+919876543210", "SP-7K3D9Q", "Badminton Court 1", "Payment status: SUCCESSFUL", "Payment gateway: Razorpay", "pay_123", "RCP-ABCD2345", "Total amount paid: ₹720.00", "Total booking duration: 2 hours"]) {
      expect(e.text).toContain(fact);
    }
    expect(e.text).toContain("This booking has been successfully confirmed, and the payment has been received.");
    expect(e.html).toContain("NEW COURT BOOKING CONFIRMED");
    expect(e.text).not.toContain("See you on the court.");
  });

  it("subjects never contain line breaks", () => {
    const e = ownerNotificationEmail(buildReceipt(source({ customerName: "Evil\r\nBcc: x@y.z" })), { adminUrl: "https://x" });
    expect(e.subject).not.toMatch(/[\r\n]/);
  });

  it("monthly plan emails show the plan, period and daily time", () => {
    const m = buildReceipt(source({ kind: "MONTHLY", planMonths: 3, date: "2027-01-01", endDate: "2027-03-31", startMinute: 360, endMinute: 420, subtotal: 1_950_000, discount: 0, total: 1_950_000, offerName: null, offerDiscountBps: null }));
    const e = ownerNotificationEmail(m, { adminUrl: "https://x" });
    expect(e.text).toContain("Booking type: Long-term");
    expect(e.text).toContain("Selected plan: 3-month rental plan (Monday to Saturday)");
    expect(e.text).toContain("Rental start date: Friday, 1 January 2027");
    expect(e.text).toContain("Rental end date: Wednesday, 31 March 2027");
    expect(e.text).toContain("Daily booking time: 6:00 – 7:00 AM");
    expect(e.text).toContain("Total playing days: 77 days");
  });
});

describe("PDF receipt", () => {
  it("renders a one-page A4 PDF, identical every time for the same payment", async () => {
    const r = buildReceipt(source());
    const a = await renderReceiptPdf(r, { paidAt });
    const b = await renderReceiptPdf(r, { paidAt });
    expect(Buffer.from(a.slice(0, 5)).toString()).toBe("%PDF-");
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const doc = await PDFDocument.load(a);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toContain("RCP-ABCD2345");
    expect(doc.getCreationDate()?.getTime()).toBe(paidAt.getTime());
  });

  it("fits the longest receipt (12-month plan, long names) above the footer", async () => {
    const r = buildReceipt(
      source({
        kind: "MONTHLY",
        planMonths: 12,
        date: "2027-01-01",
        endDate: "2027-12-31",
        startMinute: 1380,
        endMinute: 1440,
        subtotal: 7_200_000,
        discount: 100,
        total: 7_199_900,
        offerName: "A really rather long promotional offer name for testing",
        offerDiscountBps: 1,
        customerName: "Bartholomew Alexander Fitzgerald-Montgomery Venkataraman",
        customerEmail: "a.very.long.email.address.for.wrapping.tests@some-long-domain-name.example.com",
      }),
    );
    let layout = { contentBottom: 0, footerTop: 1 };
    await renderReceiptPdf(r, { paidAt, onLayout: (l) => (layout = l) });
    expect(layout.contentBottom).toBeGreaterThan(layout.footerTop);
  });

  it("makes any text drawable with the built-in font", () => {
    expect(pdfText("₹1,350.00")).toBe("Rs. 1,350.00");
    expect(pdfText("−₹180")).toBe("-Rs. 180");
    expect(pdfText("José Müller")).toBe("Jose Muller");
    expect(pdfText("राहुल")).toMatch(/^\?+$/);
    expect(pdfText("6:00 – 7:00 AM · 1 hour × 3")).toBe("6:00 – 7:00 AM · 1 hour × 3");
  });
});

describe("booking requests require a valid customer email", () => {
  const hourly = { courtId: "4c1b6f2e-7f0a-4a52-9a54-2c1d1a3b9e10", date: "2026-12-20", startMinute: 420, duration: 60, name: "Asha Patil", phone: "9876543210" };
  const monthly = { type: "monthly", courtId: hourly.courtId, startDate: "2027-01-01", months: 3, startMinute: 420, name: "Asha Patil", phone: "9876543210" };

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["spaces only", "   "],
    ["no @", "asha.example.com"],
    ["no domain", "asha@"],
  ])("rejects %s email (hourly and monthly)", (_label, email) => {
    expect(bookingRequestSchema.safeParse({ ...hourly, email }).success).toBe(false);
    expect(monthlyBookingRequestSchema.safeParse({ ...monthly, email }).success).toBe(false);
  });

  it("trims and lower-cases the email before it is stored", () => {
    expect(bookingRequestSchema.parse({ ...hourly, email: "  Asha.Patil@Example.COM " }).email).toBe("asha.patil@example.com");
    expect(monthlyBookingRequestSchema.parse({ ...monthly, email: " Asha@Example.com" }).email).toBe("asha@example.com");
  });
});
