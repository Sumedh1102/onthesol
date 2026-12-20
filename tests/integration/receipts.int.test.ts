import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { db } from "@/server/db";
import { bookings, courts, notificationDeliveries, payments } from "@/server/db/schema";
import { addDays, todayInTz } from "@/lib/time";
import { createBookingHold, createMonthlyHold, expireStaleHolds } from "@/server/services/bookings";
import { createOffer } from "@/server/services/offers";
import { cancelPaidBooking, completeCashRefund } from "@/server/services/admin";
import { checkBookingPayment, reconcilePayments, recordCapture, recordFailure, startCheckout, verifyCheckout } from "@/server/payments/service";
import { receiptForBooking, retryBookingNotifications, retryDelivery } from "@/server/notifications/booking";
import { runScheduledJobs } from "@/server/services/jobs";
import { bookingAccessToken } from "@/server/security";
import { POST as webhook } from "@/app/api/payments/webhook/razorpay/route";
import { GET as downloadReceipt } from "@/app/api/bookings/[code]/receipt/route";
import { fakePay } from "../fake-razorpay";
import { fakeResend, type FakeEmail } from "../fake-resend";

/**
 * Receipt emails end to end: real PostgreSQL, the real payment lifecycle, the fake Razorpay
 * API and a fake Resend (no email leaves the machine). Covers hourly, multi-hour, monthly
 * (1/3/6/12) and discounted bookings; failed/pending payments; duplicate webhooks; Resend
 * outages and retries; the receipt download; and who gets which email.
 */

const H = 60;
const FAKE = process.env.FAKE_RAZORPAY_URL!;
const RESEND = process.env.FAKE_RESEND_URL!;
const OWNER = "onthesol74@gmail.com";
// Tomorrow: always inside the hourly booking window.
const DAY = addDays(todayInTz(), 1);
const customer = { name: "Receipt Player", phone: "+919812345678", email: "receipt.player@example.com" };

let ids: Record<string, { id: string; sportId: string }> = {};
async function court(slug: string) {
  if (!ids[slug]) ids = Object.fromEntries((await db.select({ id: courts.id, slug: courts.slug, sportId: courts.sportId }).from(courts)).map((r) => [r.slug, { id: r.id, sportId: r.sportId }]));
  return ids[slug]!;
}

async function payHourly(slug: string, startMinute: number, slots = 1, opts: { date?: string; email?: string } = {}) {
  const booking = await createBookingHold({ courtId: (await court(slug)).id, date: opts.date ?? DAY, startMinute, duration: slots * H, customer: { ...customer, email: opts.email ?? customer.email } });
  const checkout = await startCheckout(booking);
  const paid = await fakePay(FAKE, checkout.orderId);
  return { booking, checkout, paid };
}

const confirm = ({ booking, checkout, paid }: Awaited<ReturnType<typeof payHourly>>) =>
  verifyCheckout({ code: booking.code, orderId: checkout.orderId, paymentId: paid.paymentId, signature: paid.signature });

async function emails(): Promise<FakeEmail[]> {
  return (await fakeResend.emails(RESEND)).emails;
}
const byRecipient = (list: FakeEmail[], to: string) => list.filter((e) => e.to.includes(to));

async function deliveries(bookingId: string) {
  return db.select().from(notificationDeliveries).where(eq(notificationDeliveries.bookingId, bookingId));
}

function pdfOf(email: FakeEmail) {
  expect(email.attachments).toHaveLength(1);
  const a = email.attachments![0]!;
  expect(a.filename).toMatch(/^On-The-Sol-Receipt-RCP-[A-Z0-9]+\.pdf$/);
  expect(a.content_type).toBe("application/pdf");
  return Buffer.from(a.content, "base64");
}

function signedWebhook(body: unknown, eventId: string) {
  const raw = JSON.stringify(body);
  const signature = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest("hex");
  return new Request("http://localhost/api/payments/webhook/razorpay", {
    method: "POST",
    headers: { "content-type": "application/json", "x-razorpay-signature": signature, "x-razorpay-event-id": eventId },
    body: raw,
  });
}

beforeEach(async () => {
  await db.execute(sql`TRUNCATE bookings, booking_events, payments, court_blocks, payment_webhook_events, notification_deliveries, offers RESTART IDENTITY CASCADE`);
  await fakeResend.reset(RESEND);
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  await (globalThis as { __smashpointPool?: { end(): Promise<void> } }).__smashpointPool?.end();
});

describe("successful payments send the receipt and the owner notification", () => {
  it("TEST 1 · one-hour booking: customer receipt + owner notification, both with the same PDF", async () => {
    const flow = await payHourly("badminton-court-1", 7 * H);
    expect((await confirm(flow)).status).toBe("CONFIRMED");

    const sent = await emails();
    expect(sent).toHaveLength(2);
    const [toCustomer] = byRecipient(sent, customer.email);
    const [toOwner] = byRecipient(sent, OWNER);
    const [payment] = await db.select().from(payments).where(eq(payments.bookingId, flow.booking.id));

    // Customer: their own address only, the receipt email.
    expect(toCustomer!.to).toEqual([customer.email]);
    expect(toCustomer!.subject).toBe(`Booking Confirmed – On The Sol | ${flow.booking.code}`);
    expect(toCustomer!.text).toContain(`Hello ${customer.name},`);
    expect(toCustomer!.text).not.toContain("NEW COURT BOOKING CONFIRMED");
    expect(toCustomer!.html).toContain("Please find your official payment receipt attached");
    expect(toCustomer!.from).toBe(process.env.EMAIL_FROM);

    // Owner: onthesol74@gmail.com only, the booking notification.
    expect(toOwner!.to).toEqual([OWNER]);
    expect(toOwner!.subject).toBe(`NEW BOOKING CONFIRMED – ${customer.name} – On The Sol`);
    expect(toOwner!.reply_to).toBe(customer.email);
    for (const fact of [customer.name, customer.email, customer.phone, flow.booking.code, "Badminton", "Badminton Court 1", "Start time: 7:00 AM", "End time: 8:00 AM", "Total booking duration: 1 hour", "Payment status: SUCCESSFUL", flow.paid.paymentId, payment!.receiptNumber, "Total amount paid: ₹500.00"]) {
      expect(toOwner!.text).toContain(fact);
    }
    expect(toOwner!.text).toContain("This booking has been successfully confirmed, and the payment has been received.");

    // The same PDF attached to both, and it is the receipt the booking page downloads.
    const a = pdfOf(toCustomer!);
    const b = pdfOf(toOwner!);
    expect(a.equals(b)).toBe(true);
    const doc = await receiptForBooking(flow.booking.id);
    expect(Buffer.from(doc!.pdf).equals(a)).toBe(true);
    expect(doc!.receipt).toMatchObject({ receiptNumber: payment!.receiptNumber, bookingCode: flow.booking.code, paymentId: flow.paid.paymentId, customer: { email: customer.email } });
    expect((await PDFDocument.load(a)).getPageCount()).toBe(1);

    // Two tracked deliveries, both SENT with Resend's ids, keyed per payment.
    const rows = await deliveries(flow.booking.id);
    expect(rows.map((r) => [r.kind, r.status, r.recipient, r.attempts]).sort()).toEqual([
      ["CUSTOMER_RECEIPT", "SENT", customer.email, 1],
      ["OWNER_BOOKING_NOTIFICATION", "SENT", OWNER, 1],
    ]);
    expect(rows.every((r) => r.providerMessageId?.startsWith("email_") && r.dedupeKey?.endsWith(payment!.id) && r.paymentId === payment!.id)).toBe(true);
    expect(new Set(sent.map((e) => e.idempotencyKey))).toEqual(new Set(rows.map((r) => r.dedupeKey)));
  });

  it("TEST 2 · multiple consecutive hours: start, end, duration and amount", async () => {
    const flow = await payHourly("badminton-court-1", 18 * H, 3);
    await confirm(flow);
    expect(flow.booking.total).toBe(150_000); // 3 × ₹500
    const doc = await receiptForBooking(flow.booking.id);
    const rows = Object.fromEntries(doc!.receipt.bookingRows);
    expect(rows).toMatchObject({ "Start time": "6:00 PM", "End time": "9:00 PM", "Number of hours": "3 slots (3 hours)", "Total booking duration": "3 hours" });
    expect(doc!.receipt.amounts).toEqual({ base: 150_000, discount: 0, offer: null, paid: 150_000 });
    const [owner] = byRecipient(await emails(), OWNER);
    expect(owner!.text).toContain("Total amount paid: ₹1,500.00");
    expect(owner!.text).toContain("Number of hours: 3 slots (3 hours)");
  });

  it("TEST 4 · discounted booking: base, discount, offer and the amount actually captured", async () => {
    const { sportId } = await court("badminton-court-2");
    // A fixed ₹100 offer: taken once from the hours after the first (2 × ₹400 → ₹700).
    await createOffer({ name: "Receipt Offer", discountType: "FIXED", discountBps: null, amountOff: 10_000, validFrom: DAY, validUntil: DAY, scope: "SPORT", sportId, courtId: null, isActive: true }, null as unknown as string);
    const flow = await payHourly("badminton-court-2", 10 * H, 2);
    expect([flow.booking.subtotal, flow.booking.discount, flow.booking.total]).toEqual([80_000, 10_000, 70_000]);
    await confirm(flow);
    const [payment] = await db.select().from(payments).where(eq(payments.bookingId, flow.booking.id));
    expect(payment!.amount).toBe(70_000);
    const doc = await receiptForBooking(flow.booking.id);
    expect(doc!.receipt.amountRows).toEqual([
      ["Base booking amount", "₹800.00"],
      ["Applicable discount", "-₹100.00"],
      ["Offer applied", "Receipt Offer (₹100 OFF)"],
      ["Final amount paid", "₹700.00"],
    ]);
    const [toCustomer] = byRecipient(await emails(), customer.email);
    expect(toCustomer!.text).toContain("Final amount paid: ₹700.00");
    expect(toCustomer!.text).toContain("Offer applied: Receipt Offer (₹100 OFF)");
  });
});

describe("TEST 3 · monthly and long-term plans", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-29T09:00:00+05:30")); // January 2027's plans are open
  });

  it.each([
    [1, "Monthly", "Sunday, 31 January 2027", 26],
    [3, "Long-term", "Wednesday, 31 March 2027", 77],
    [6, "Long-term", "Wednesday, 30 June 2027", 155],
    [12, "Long-term", "Friday, 31 December 2027", 313],
  ])("%i-month plan: plan, period, daily time, playing days and price", async (months, type, end, days) => {
    const booking = await createMonthlyHold({ courtId: (await court("badminton-court-1")).id, startDate: "2027-01-01", months, startMinute: 6 * H, customer });
    const checkout = await startCheckout(booking);
    const paid = await fakePay(FAKE, checkout.orderId);
    expect(await recordCapture({ orderId: checkout.orderId, paymentId: paid.paymentId, amount: booking.total })).toBe("captured");

    const sent = await emails();
    expect(sent).toHaveLength(2);
    const [owner] = byRecipient(sent, OWNER);
    for (const fact of [
      `Booking type: ${type}`,
      `Selected plan: ${months}-month rental plan (Monday to Saturday)`,
      "Rental start date: Friday, 1 January 2027",
      `Rental end date: ${end}`,
      "Daily booking time: 6:00 – 7:00 AM",
      `Total playing days: ${days} days`,
    ]) {
      expect(owner!.text).toContain(fact);
    }
    const doc = await receiptForBooking(booking.id);
    expect(doc!.receipt.amounts.paid).toBe(booking.total);
    expect(doc!.receipt.amounts.discount).toBe(0);
    expect((await PDFDocument.load(doc!.pdf)).getPageCount()).toBe(1);
  });
});

describe("nothing is sent for payments that aren't successful", () => {
  it("TEST 5 · failed payment: no receipt, no owner notification", async () => {
    const booking = await createBookingHold({ courtId: (await court("pickleball-court-1")).id, date: DAY, startMinute: 9 * H, duration: H, customer });
    const checkout = await startCheckout(booking);
    await fakePay(FAKE, checkout.orderId, "failed");
    await recordFailure(checkout.orderId, "Your card was declined.");
    await db.update(bookings).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(bookings.id, booking.id));
    await expireStaleHolds(db);
    await runScheduledJobs();
    expect(await emails()).toEqual([]);
    expect(await deliveries(booking.id)).toEqual([]);
    expect(await receiptForBooking(booking.id)).toBeNull();
  });

  it("TEST 6 · pending payment (checkout opened, payment still processing): no receipt yet", async () => {
    const booking = await createBookingHold({ courtId: (await court("pickleball-court-1")).id, date: DAY, startMinute: 10 * H, duration: H, customer });
    const checkout = await startCheckout(booking);
    await fakePay(FAKE, checkout.orderId, "created"); // e.g. a UPI request waiting for approval
    expect((await checkBookingPayment(booking.code)).payment).toBe("processing");
    await db.update(payments).set({ createdAt: new Date(Date.now() - 5 * 60_000) }).where(eq(payments.bookingId, booking.id));
    await runScheduledJobs();
    expect(await emails()).toEqual([]);
    expect(await deliveries(booking.id)).toEqual([]);
    expect(await receiptForBooking(booking.id)).toBeNull();
  });

  it("a late payment refunded because the slot was taken sends no confirmation", async () => {
    const late = await createBookingHold({ courtId: (await court("basketball-court-1")).id, date: DAY, startMinute: 12 * H, duration: H, customer });
    const checkout = await startCheckout(late);
    await db.update(bookings).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(bookings.id, late.id));
    await createBookingHold({ courtId: (await court("basketball-court-1")).id, date: DAY, startMinute: 12 * H, duration: H, customer: { ...customer, email: "other@example.com" } });
    const paid = await fakePay(FAKE, checkout.orderId);
    expect(await recordCapture({ orderId: checkout.orderId, paymentId: paid.paymentId, amount: late.total })).toBe("refunded");
    const sent = await emails();
    expect(sent.some((e) => /Booking Confirmed|NEW BOOKING CONFIRMED/.test(e.subject))).toBe(false);
    expect(byRecipient(sent, OWNER)).toEqual([]);
  });
});

describe("TEST 7 · duplicate confirmations never duplicate emails", () => {
  it("browser callback + the same webhook delivered three times + reconciliation → one email each, one receipt number", async () => {
    const flow = await payHourly("badminton-court-2", 15 * H);
    await confirm(flow);
    const body = { event: "payment.captured", payload: { payment: { entity: { id: flow.paid.paymentId, order_id: flow.checkout.orderId, amount: flow.booking.total, currency: "INR", status: "captured" } } } };
    for (let i = 0; i < 3; i++) expect((await webhook(signedWebhook(body, "evt_receipt_dup"))).status).toBe(200);
    // A different event id for the same payment (e.g. order.paid) is processed but changes nothing.
    expect((await webhook(signedWebhook({ ...body, event: "order.paid" }, "evt_receipt_dup_2"))).status).toBe(200);
    await verifyCheckout({ code: flow.booking.code, orderId: flow.checkout.orderId, paymentId: flow.paid.paymentId, signature: flow.paid.signature });
    await reconcilePayments();
    await runScheduledJobs();

    const sent = await emails();
    expect(byRecipient(sent, customer.email)).toHaveLength(1);
    expect(byRecipient(sent, OWNER)).toHaveLength(1);
    const rows = await deliveries(flow.booking.id);
    expect(rows).toHaveLength(2);
    const receiptNumbers = (await db.select({ r: payments.receiptNumber }).from(payments).where(and(eq(payments.bookingId, flow.booking.id), eq(payments.status, "PAID")))).map((r) => r.r);
    expect(receiptNumbers).toHaveLength(1);
    expect((await receiptForBooking(flow.booking.id))!.receipt.receiptNumber).toBe(receiptNumbers[0]);
  });

  it("a webhook that confirms first (callback lost) also sends exactly once", async () => {
    const flow = await payHourly("badminton-court-2", 16 * H);
    const body = { event: "payment.captured", payload: { payment: { entity: { id: flow.paid.paymentId, order_id: flow.checkout.orderId, amount: flow.booking.total, currency: "INR", status: "captured" } } } };
    expect((await webhook(signedWebhook(body, "evt_webhook_first"))).status).toBe(200);
    await confirm(flow);
    const sent = await emails();
    expect(sent).toHaveLength(2);
    expect(new Set(sent.map((e) => e.to[0]))).toEqual(new Set([customer.email, OWNER]));
  });
});

describe("TEST 9 · Resend failures", () => {
  it("booking stays confirmed, the failure is recorded, and the retry sends only what failed", async () => {
    await fakeResend.fail(RESEND, 1, 503); // the first email (customer receipt) is rejected
    const flow = await payHourly("table-tennis-table-1", 11 * H);
    expect((await confirm(flow)).status).toBe("CONFIRMED");

    const [b] = await db.select().from(bookings).where(eq(bookings.id, flow.booking.id));
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, flow.booking.id));
    expect(b!.status).toBe("CONFIRMED");
    expect(p!.status).toBe("PAID");

    let rows = await deliveries(flow.booking.id);
    const customerRow = rows.find((r) => r.kind === "CUSTOMER_RECEIPT")!;
    const ownerRow = rows.find((r) => r.kind === "OWNER_BOOKING_NOTIFICATION")!;
    expect(customerRow).toMatchObject({ status: "FAILED", attempts: 1, providerMessageId: null, sentAt: null });
    expect(customerRow.error).toMatch(/Resend responded 503/);
    expect(ownerRow).toMatchObject({ status: "SENT", attempts: 1 });
    expect(await emails()).toHaveLength(1); // only the owner's went through

    // Not retried before the backoff…
    expect((await retryBookingNotifications()).retried).toBe(0);
    // …then the scheduled retry sends the customer's receipt only.
    const later = await retryBookingNotifications(new Date(Date.now() + 11 * 60_000));
    expect(later).toMatchObject({ retried: 1, sent: 1, failed: 0 });
    rows = await deliveries(flow.booking.id);
    expect(rows.find((r) => r.kind === "CUSTOMER_RECEIPT")).toMatchObject({ status: "SENT", attempts: 2 });
    expect(rows.find((r) => r.kind === "OWNER_BOOKING_NOTIFICATION")).toMatchObject({ status: "SENT", attempts: 1 });
    const sent = await emails();
    expect(byRecipient(sent, customer.email)).toHaveLength(1);
    expect(byRecipient(sent, OWNER)).toHaveLength(1);
    // Same receipt in both, despite being generated at different times.
    expect(pdfOf(byRecipient(sent, customer.email)[0]!).equals(pdfOf(byRecipient(sent, OWNER)[0]!))).toBe(true);

    // A SENT delivery can't be re-sent, even by an admin retry.
    expect(await retryDelivery(ownerRow.id)).toBeNull();
    expect(await emails()).toHaveLength(2);
  });

  it("owner email failing is retried on its own; an admin can retry it straight away", async () => {
    const flow = await payHourly("table-tennis-table-1", 12 * H);
    await confirm(flow);
    // Record the owner's delivery as failed (the customer's stays SENT).
    const owner = (await deliveries(flow.booking.id)).find((r) => r.kind === "OWNER_BOOKING_NOTIFICATION")!;
    await db.update(notificationDeliveries).set({ status: "FAILED", error: "Resend responded 500", sentAt: null, providerMessageId: null }).where(eq(notificationDeliveries.id, owner.id));
    await fakeResend.reset(RESEND); // forget idempotency keys, as after Resend's 24 h window
    expect((await retryDelivery(owner.id))?.status).toBe("SENT");
    const sent = await emails();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([OWNER]);
    expect((await deliveries(flow.booking.id)).find((r) => r.kind === "CUSTOMER_RECEIPT")).toMatchObject({ status: "SENT", attempts: 1 });
  });

  it("keeps the booking confirmed when Resend is unreachable, and a lost response can't cause a duplicate", async () => {
    const flow = await payHourly("pickleball-court-1", 14 * H);
    await confirm(flow);
    const customerRow = (await deliveries(flow.booking.id)).find((r) => r.kind === "CUSTOMER_RECEIPT")!;
    // Pretend the process died after Resend accepted the email but before we recorded it.
    await db.update(notificationDeliveries).set({ status: "QUEUED", sentAt: null, lockedUntil: new Date(Date.now() - 1000), lastAttemptAt: new Date(Date.now() - 20 * 60_000) }).where(eq(notificationDeliveries.id, customerRow.id));
    await retryBookingNotifications();
    // Resend's idempotency key returns the original email: still one email to the customer.
    expect(byRecipient(await emails(), customer.email)).toHaveLength(1);
    expect((await deliveries(flow.booking.id)).find((r) => r.kind === "CUSTOMER_RECEIPT")!.status).toBe("SENT");
  });

  it("emails switched off: deliveries are SKIPPED, never SENT, and the booking is confirmed", async () => {
    const key = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    try {
      const flow = await payHourly("pickleball-court-1", 15 * H);
      expect((await confirm(flow)).status).toBe("CONFIRMED");
      const rows = await deliveries(flow.booking.id);
      expect(rows.map((r) => r.status)).toEqual(["SKIPPED", "SKIPPED"]);
      expect(rows[0]!.error).toMatch(/RESEND_API_KEY/);
      expect(await emails()).toEqual([]);
    } finally {
      process.env.RESEND_API_KEY = key;
    }
  });

  it("the safety net queues notifications for a confirmed payment that has none", async () => {
    const flow = await payHourly("pickleball-court-1", 16 * H);
    await confirm(flow);
    await db.delete(notificationDeliveries).where(eq(notificationDeliveries.bookingId, flow.booking.id));
    await db.update(payments).set({ paidAt: new Date(Date.now() - 10 * 60_000) }).where(eq(payments.bookingId, flow.booking.id));
    await fakeResend.reset(RESEND);
    const result = await retryBookingNotifications();
    expect(result).toMatchObject({ queued: 1, retried: 2, sent: 2 });
    expect(await emails()).toHaveLength(2);
  });

  it("a booking cancelled before a retry isn't announced as confirmed", async () => {
    await fakeResend.fail(RESEND, 2);
    const flow = await payHourly("basketball-court-1", 9 * H);
    await confirm(flow);
    await cancelPaidBooking(flow.booking.id, { reason: "Customer asked", amount: 70_000, status: "PENDING", refundedOn: null, notes: null, actorId: null as unknown as string });
    await retryBookingNotifications(new Date(Date.now() + 11 * 60_000));
    // Only the cancellation notice goes out; the failed confirmations are skipped, not retried.
    expect((await emails()).map((e) => e.subject)).toEqual([expect.stringMatching(/^Booking Cancelled/)]);
    const rows = await deliveries(flow.booking.id);
    expect(rows.filter((r) => r.kind !== "BOOKING_CANCELLED").map((r) => r.status)).toEqual(["SKIPPED", "SKIPPED"]);
  });
});

describe("TEST 10 · receipt download from the booking page", () => {
  it("serves the same PDF as the emails, only with the booking's signed token", async () => {
    const flow = await payHourly("badminton-court-1", 20 * H, 2);
    await confirm(flow);
    const emailed = pdfOf(byRecipient(await emails(), customer.email)[0]!);
    const url = (t: string) => new NextRequest(`http://localhost/api/bookings/${flow.booking.code}/receipt?t=${t}`);
    const ctx = { params: Promise.resolve({ code: flow.booking.code }) };

    const res = await downloadReceipt(url(bookingAccessToken(flow.booking.code)), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(/attachment; filename="On-The-Sol-Receipt-RCP-/);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.from(await res.arrayBuffer()).equals(emailed)).toBe(true);

    expect((await downloadReceipt(url("forged-token"), ctx)).status).toBe(404);
    expect((await downloadReceipt(url(bookingAccessToken("SP-AAAAAA")), ctx)).status).toBe(404);
  });

  it("there is no receipt for an unpaid booking", async () => {
    const booking = await createBookingHold({ courtId: (await court("badminton-court-1")).id, date: DAY, startMinute: 8 * H, duration: H, customer });
    await startCheckout(booking);
    const res = await downloadReceipt(new NextRequest(`http://localhost/api/bookings/${booking.code}/receipt?t=${bookingAccessToken(booking.code)}`), { params: Promise.resolve({ code: booking.code }) });
    expect(res.status).toBe(404);
  });
});

describe("TEST 11 · recipients", () => {
  it("the customer never gets the owner's notification and the owner never gets the customer's receipt", async () => {
    const a = await payHourly("badminton-court-1", 9 * H, 1, { email: "first.customer@example.com" });
    const b = await payHourly("badminton-court-2", 9 * H, 1, { email: "second.customer@example.com" });
    await confirm(a);
    await confirm(b);
    const sent = await emails();
    expect(sent).toHaveLength(4);
    for (const e of sent) expect(e.to).toHaveLength(1);
    for (const address of ["first.customer@example.com", "second.customer@example.com"]) {
      const mine = byRecipient(sent, address);
      expect(mine).toHaveLength(1);
      expect(mine[0]!.subject).toMatch(/^Booking Confirmed – On The Sol \| SP-/);
    }
    const owner = byRecipient(sent, OWNER);
    expect(owner).toHaveLength(2);
    expect(owner.every((e) => e.subject.startsWith("NEW BOOKING CONFIRMED – "))).toBe(true);
    expect(byRecipient(sent, "first.customer@example.com")[0]!.subject).toContain(a.booking.code);
  });

  it("BOOKING_NOTIFICATION_EMAIL redirects owner notifications", async () => {
    process.env.BOOKING_NOTIFICATION_EMAIL = "frontdesk@onthesol.test";
    try {
      await confirm(await payHourly("badminton-court-1", 10 * H));
      const sent = await emails();
      expect(byRecipient(sent, "frontdesk@onthesol.test")).toHaveLength(1);
      expect(byRecipient(sent, OWNER)).toHaveLength(0);
    } finally {
      process.env.BOOKING_NOTIFICATION_EMAIL = "";
    }
  });
});

describe("cancellation with a manual cash refund: customer notifications", () => {
  const ACTOR = null as unknown as string;

  it("tells the customer the booking is cancelled and the cash refund is pending, then that it was handed over — never an online refund", async () => {
    const flow = await payHourly("badminton-court-1", 7 * H);
    await confirm(flow);
    await fakeResend.reset(RESEND);

    await cancelPaidBooking(flow.booking.id, { reason: "Court maintenance", amount: 50_000, status: "PENDING", refundedOn: null, notes: null, actorId: ACTOR });
    let sent = await emails();
    expect(sent).toHaveLength(1);
    const [cancelled] = sent;
    expect(cancelled!.to).toEqual([customer.email]);
    expect(cancelled!.subject).toContain(flow.booking.code);
    for (const fact of [flow.booking.code, "Badminton Court 1", "Court maintenance", "₹500", "Cash", "Pending"]) expect(cancelled!.text).toContain(fact);
    for (const email of sent) expect(`${email.subject} ${email.text} ${email.html}`).not.toMatch(/razorpay|refund (has been )?processed|credited to your/i);

    await completeCashRefund(flow.booking.id, { refundedOn: todayInTz(), notes: null, actorId: ACTOR });
    sent = await emails();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.text).toContain("₹500");
    expect(sent[1]!.text).toMatch(/cash/i);
    expect(`${sent[1]!.subject} ${sent[1]!.text} ${sent[1]!.html}`).not.toMatch(/razorpay/i);

    const rows = await deliveries(flow.booking.id);
    expect(rows.filter((r) => r.kind === "BOOKING_CANCELLED" || r.kind === "CASH_REFUND_COMPLETED").map((r) => [r.kind, r.status]).sort()).toEqual([
      ["BOOKING_CANCELLED", "SENT"],
      ["CASH_REFUND_COMPLETED", "SENT"],
    ]);
  });

  it("a cash refund recorded as already handed over sends a single cancellation email saying so", async () => {
    const flow = await payHourly("pickleball-court-1", 8 * H);
    await confirm(flow);
    await fakeResend.reset(RESEND);
    await cancelPaidBooking(flow.booking.id, { reason: "Rain", amount: 20_000, status: "COMPLETED", refundedOn: todayInTz(), notes: null, actorId: ACTOR });
    const sent = await emails();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("₹200");
    expect(sent[0]!.text).toMatch(/Refunded in cash/i);
  });
});
