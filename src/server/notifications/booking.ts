import "server-only";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { bookings, cashRefunds, courts, notificationDeliveries, payments, sports } from "@/server/db/schema";
import { site } from "@/content/site";
import { NOTIFICATION_KIND, buildReceipt, receiptFileName, type Receipt, type ReceiptSource } from "@/lib/receipt";
import { EMAIL_PROVIDER, deliverEmail, type DeliveryResult } from "@/server/email";
import { renderReceiptPdf } from "@/server/receipts/pdf";
import { bookingAccessToken } from "@/server/security";
import { bookingNotificationEmail, dedupeKey } from "./config";
import { bookingDateLabel, bookingTimeLabel } from "@/lib/booking/describe";
import { bookingCancelledEmail, cashRefundCompletedEmail, customerReceiptEmail, ownerNotificationEmail, type CancellationNotice } from "./templates";

/**
 * Receipt emails for paid bookings.
 *
 * When `recordCapture` (server/payments/service.ts) confirms a booking — whichever way the
 * payment was confirmed: browser callback, webhook or reconciliation — it calls
 * `sendBookingNotifications(paymentId)` exactly once. That queues two independent deliveries
 * in notification_deliveries, one per kind, keyed `<kind>:<payment id>` (unique), and sends them:
 *
 *   CUSTOMER_RECEIPT             → the booking's email address; the PDF receipt attached
 *   OWNER_BOOKING_NOTIFICATION   → BOOKING_NOTIFICATION_EMAIL; the same PDF attached
 *
 * Each row moves QUEUED → SENT / FAILED / SKIPPED. A FAILED row is retried by the scheduled job
 * (`retryBookingNotifications`) without touching the other kind; a SENT row is never sent again.
 * The receipt number is the payment's own `receipt_number`, so retries never mint a new one.
 * Email trouble never changes a booking or payment: the booking stays confirmed.
 */

/** Attempts per delivery before the scheduled job gives up (an admin can still retry it). */
export const MAX_ATTEMPTS = 8;
/** How long a sender owns a claimed row. */
const LOCK_MS = 5 * 60_000;
/** Minimum wait between automatic attempts of a failed delivery. */
const RETRY_BACKOFF_MS = 10 * 60_000;

/* ────────────────────────────────────────────────────────────────────────── */
/* Receipt                                                                   */
/* ────────────────────────────────────────────────────────────────────────── */

type PaidRecord = { source: ReceiptSource; paymentId: string; bookingId: string; bookingStatus: string; paidAt: Date };

/** A PAID Razorpay payment with its booking, court and sport, or null. */
async function paidRecord(where: ReturnType<typeof eq>): Promise<PaidRecord | null> {
  const [row] = await db
    .select({ b: bookings, p: payments, court: courts.name, sport: sports.name })
    .from(payments)
    .innerJoin(bookings, eq(bookings.id, payments.bookingId))
    .innerJoin(courts, eq(courts.id, bookings.courtId))
    .innerJoin(sports, eq(sports.id, bookings.sportId))
    .where(and(where, eq(payments.status, "PAID"), isNotNull(payments.providerPaymentId), isNotNull(payments.paidAt)))
    .orderBy(desc(payments.paidAt))
    .limit(1);
  if (!row) return null;
  return {
    source: { booking: row.b, courtName: row.court, sportName: row.sport, payment: row.p },
    paymentId: row.p.id,
    bookingId: row.b.id,
    bookingStatus: row.b.status,
    paidAt: row.p.paidAt!,
  };
}

export type ReceiptDocument = { receipt: Receipt; pdf: Uint8Array; fileName: string };

async function renderReceipt(record: PaidRecord): Promise<ReceiptDocument> {
  const receipt = buildReceipt(record.source);
  return { receipt, pdf: await renderReceiptPdf(receipt, { paidAt: record.paidAt }), fileName: receiptFileName(receipt.receiptNumber) };
}

const CONFIRMED = new Set(["PAID", "CONFIRMED"]);

/**
 * The official receipt of a confirmed booking (its PAID payment), for the download on the
 * booking page. Null when the booking isn't paid and confirmed.
 */
export async function receiptForBooking(bookingId: string): Promise<ReceiptDocument | null> {
  const record = await paidRecord(eq(payments.bookingId, bookingId));
  if (!record || !CONFIRMED.has(record.bookingStatus)) return null;
  return renderReceipt(record);
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Queue + send                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Creates the two tracked deliveries of a paid, confirmed booking (no-op for rows that already
 * exist). Returns false when the payment/booking isn't in a state that may be announced.
 */
export async function queueBookingNotifications(paymentId: string): Promise<boolean> {
  const record = await paidRecord(eq(payments.id, paymentId));
  if (!record || record.bookingStatus !== "CONFIRMED") return false;
  const customer = record.source.booking.customerEmail;
  const base = { channel: "EMAIL" as const, provider: EMAIL_PROVIDER, bookingId: record.bookingId, paymentId: record.paymentId, status: "QUEUED" as const };
  await db
    .insert(notificationDeliveries)
    .values([
      { ...base, kind: NOTIFICATION_KIND.customerReceipt, dedupeKey: dedupeKey(NOTIFICATION_KIND.customerReceipt, paymentId), recipient: (customer ?? "(no email on booking)").slice(0, 180) },
      { ...base, kind: NOTIFICATION_KIND.ownerNotification, dedupeKey: dedupeKey(NOTIFICATION_KIND.ownerNotification, paymentId), recipient: bookingNotificationEmail() },
    ])
    .onConflictDoNothing({ target: notificationDeliveries.dedupeKey });
  return true;
}

type Delivery = typeof notificationDeliveries.$inferSelect;

/** Claims a QUEUED/FAILED delivery for sending (atomic: concurrent senders can't both win). */
async function claim(id: string, opts: { force?: boolean } = {}): Promise<Delivery | null> {
  const now = new Date();
  const [row] = await db
    .update(notificationDeliveries)
    .set({ lockedUntil: new Date(now.getTime() + LOCK_MS), attempts: sql`${notificationDeliveries.attempts} + 1`, lastAttemptAt: now })
    .where(
      and(
        eq(notificationDeliveries.id, id),
        isNotNull(notificationDeliveries.kind),
        inArray(notificationDeliveries.status, opts.force ? ["QUEUED", "FAILED", "SKIPPED"] : ["QUEUED", "FAILED"]),
        or(isNull(notificationDeliveries.lockedUntil), lt(notificationDeliveries.lockedUntil, now)),
        ...(opts.force ? [] : [lt(notificationDeliveries.attempts, MAX_ATTEMPTS)]),
      ),
    )
    .returning();
  return row ?? null;
}

async function finish(id: string, result: DeliveryResult, extra: Partial<typeof notificationDeliveries.$inferInsert> = {}) {
  await db
    .update(notificationDeliveries)
    .set({
      status: result.status,
      lockedUntil: null,
      ...(result.status === "SENT" ? { providerMessageId: result.providerMessageId, sentAt: new Date(), error: null } : { error: result.error.slice(0, 300) }),
      ...extra,
    })
    .where(eq(notificationDeliveries.id, id));
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Cancellation notices (paid booking cancelled by the academy, cash refund) */
/* ────────────────────────────────────────────────────────────────────────── */

const CANCELLATION_KINDS = new Set<string>([NOTIFICATION_KIND.bookingCancelled, NOTIFICATION_KIND.cashRefundCompleted]);

/** The cancelled booking and its cash refund as the customer email describes them, or null. */
async function cancellationNotice(bookingId: string): Promise<{ notice: CancellationNotice; email: string | null } | null> {
  const [row] = await db
    .select({ b: bookings, r: cashRefunds, court: courts.name, sport: sports.name })
    .from(cashRefunds)
    .innerJoin(bookings, eq(bookings.id, cashRefunds.bookingId))
    .innerJoin(courts, eq(courts.id, bookings.courtId))
    .innerJoin(sports, eq(sports.id, bookings.sportId))
    .where(eq(cashRefunds.bookingId, bookingId))
    .limit(1);
  if (!row || row.b.status !== "CANCELLED") return null;
  return {
    email: row.b.customerEmail,
    notice: {
      bookingCode: row.b.code,
      customerName: row.b.customerName,
      sportName: row.sport,
      courtName: row.court,
      dateLabel: bookingDateLabel(row.b, "long"),
      timeLabel: bookingTimeLabel(row.b),
      amountPaid: row.r.originalAmount,
      reason: row.r.reason,
      refund: { amount: row.r.amount, status: row.r.status, refundedOn: row.r.refundedOn },
    },
  };
}

async function sendCancellation(row: Delivery): Promise<DeliveryResult> {
  const data = row.bookingId ? await cancellationNotice(row.bookingId) : null;
  let result: DeliveryResult;
  let subject = row.subject ?? "";
  if (!data) result = { status: "SKIPPED", error: "Booking is not a cancelled booking with a cash refund" };
  else if (!data.email) result = { status: "SKIPPED", error: "No customer email address on this booking" };
  else if (row.kind === NOTIFICATION_KIND.cashRefundCompleted && data.notice.refund.status !== "COMPLETED") result = { status: "SKIPPED", error: "The cash refund is not completed" };
  else {
    const code = data.notice.bookingCode;
    const bookingUrl = `${site.url}/booking/${code}?t=${bookingAccessToken(code)}`;
    const email = row.kind === NOTIFICATION_KIND.cashRefundCompleted ? cashRefundCompletedEmail(data.notice, { bookingUrl }) : bookingCancelledEmail(data.notice, { bookingUrl });
    subject = email.subject;
    result = await deliverEmail({ to: data.email, ...email, replyTo: site.contact.email, idempotencyKey: row.dedupeKey ?? undefined });
  }
  await finish(row.id, result, { recipient: (data?.email || row.recipient).slice(0, 180), subject: subject.slice(0, 200) });
  if (result.status === "FAILED") console.error(`[notifications] ${row.kind} for booking ${row.bookingId} failed: ${result.error}`);
  return result;
}

/**
 * Queues and sends a customer notice about a cancelled paid booking: BOOKING_CANCELLED when it is
 * cancelled, CASH_REFUND_COMPLETED when the cash is handed over. One delivery per cash refund and
 * kind (a FAILED one is retried like receipts). Never throws: the cancellation stands regardless.
 */
export async function sendCancellationNotice(cashRefundId: string, kind: typeof NOTIFICATION_KIND.bookingCancelled | typeof NOTIFICATION_KIND.cashRefundCompleted): Promise<void> {
  try {
    const [refund] = await db
      .select({ bookingId: cashRefunds.bookingId, paymentId: cashRefunds.paymentId, email: bookings.customerEmail })
      .from(cashRefunds)
      .innerJoin(bookings, eq(bookings.id, cashRefunds.bookingId))
      .where(eq(cashRefunds.id, cashRefundId))
      .limit(1);
    if (!refund) return;
    const [row] = await db
      .insert(notificationDeliveries)
      .values({
        channel: "EMAIL",
        provider: EMAIL_PROVIDER,
        kind,
        dedupeKey: `${kind}:${cashRefundId}`,
        bookingId: refund.bookingId,
        paymentId: refund.paymentId,
        status: "QUEUED",
        recipient: (refund.email ?? "(no email on booking)").slice(0, 180),
      })
      .onConflictDoNothing({ target: notificationDeliveries.dedupeKey })
      .returning({ id: notificationDeliveries.id });
    if (!row) return;
    const claimed = await claim(row.id);
    if (claimed) await send(claimed);
  } catch (err) {
    console.error("[notifications] could not send cancellation notice", cashRefundId, err);
  }
}

/** Sends one claimed delivery and records the outcome. Never throws. */
async function send(row: Delivery, doc?: ReceiptDocument): Promise<DeliveryResult> {
  try {
    if (row.kind && CANCELLATION_KINDS.has(row.kind)) return await sendCancellation(row);
    if (!row.paymentId) {
      const result = { status: "SKIPPED" as const, error: "Payment record no longer exists" };
      await finish(row.id, result);
      return result;
    }
    const record = await paidRecord(eq(payments.id, row.paymentId));
    if (!record || record.bookingStatus !== "CONFIRMED") {
      // Cancelled or refunded before the email went out: a "confirmed" email would be wrong now.
      const result = { status: "SKIPPED" as const, error: "Booking is no longer confirmed and paid" };
      await finish(row.id, result);
      return result;
    }
    const document = doc ?? (await renderReceipt(record));
    const { receipt } = document;
    const code = record.source.booking.code;
    const attachment = { filename: document.fileName, content: document.pdf, contentType: "application/pdf" };

    let result: DeliveryResult;
    let recipient: string;
    let subject: string;
    if (row.kind === NOTIFICATION_KIND.customerReceipt) {
      recipient = record.source.booking.customerEmail ?? "";
      const email = customerReceiptEmail(receipt, { bookingUrl: `${site.url}/booking/${code}?t=${bookingAccessToken(code)}` });
      subject = email.subject;
      result = recipient
        ? await deliverEmail({ to: recipient, ...email, replyTo: site.contact.email, attachments: [attachment], idempotencyKey: row.dedupeKey ?? undefined })
        : { status: "SKIPPED", error: "No customer email address on this booking" };
    } else if (row.kind === NOTIFICATION_KIND.ownerNotification) {
      recipient = bookingNotificationEmail();
      const email = ownerNotificationEmail(receipt, { adminUrl: `${site.url}/admin/bookings/${code}` });
      subject = email.subject;
      result = await deliverEmail({ to: recipient, ...email, replyTo: record.source.booking.customerEmail, attachments: [attachment], idempotencyKey: row.dedupeKey ?? undefined });
    } else {
      result = { status: "SKIPPED", error: `Unknown notification kind ${row.kind}` };
      recipient = row.recipient;
      subject = row.subject ?? "";
    }
    await finish(row.id, result, { recipient: (recipient || row.recipient).slice(0, 180), subject: subject.slice(0, 200) });
    if (result.status === "FAILED") console.error(`[notifications] ${row.kind} for ${code} failed: ${result.error}`);
    return result;
  } catch (err) {
    console.error("[notifications] delivery crashed", row.id, err);
    const result = { status: "FAILED" as const, error: (err instanceof Error ? err.message : "Unknown error").slice(0, 300) };
    await finish(row.id, result).catch((e) => console.error("[notifications] could not record failure", e));
    return result;
  }
}

/** Sends every pending tracked delivery of a payment. */
async function sendPending(paymentId: string) {
  const rows = await db
    .select({ id: notificationDeliveries.id })
    .from(notificationDeliveries)
    .where(and(eq(notificationDeliveries.paymentId, paymentId), isNotNull(notificationDeliveries.kind), inArray(notificationDeliveries.status, ["QUEUED", "FAILED"])));
  let doc: ReceiptDocument | undefined;
  for (const { id } of rows) {
    const row = await claim(id);
    if (!row) continue;
    if (!doc) {
      // Render the PDF once and attach the same bytes to both emails.
      const record = await paidRecord(eq(payments.id, paymentId));
      if (record && record.bookingStatus === "CONFIRMED") doc = await renderReceipt(record).catch(() => undefined);
    }
    await send(row, doc);
  }
}

/**
 * Called by `recordCapture` right after it confirms a booking. Queues and sends the customer
 * receipt and the owner notification. Never throws: the booking is confirmed regardless.
 */
export async function sendBookingNotifications(paymentId: string): Promise<void> {
  try {
    if (await queueBookingNotifications(paymentId)) await sendPending(paymentId);
  } catch (err) {
    console.error("[notifications] could not send booking notifications", paymentId, err);
  }
}

/**
 * Scheduled-job safety net: queues notifications for recently confirmed payments that have none
 * (e.g. the process stopped right after confirming) and retries FAILED deliveries with a backoff.
 */
export async function retryBookingNotifications(now = new Date()) {
  const result = { queued: 0, retried: 0, sent: 0, failed: 0 };

  const missing = await db
    .select({ id: payments.id })
    .from(payments)
    .innerJoin(bookings, eq(bookings.id, payments.bookingId))
    .where(
      and(
        eq(payments.status, "PAID"),
        eq(bookings.status, "CONFIRMED"),
        gte(payments.paidAt, new Date(now.getTime() - 6 * 3_600_000)),
        lte(payments.paidAt, new Date(now.getTime() - 2 * 60_000)),
        sql`not exists (select 1 from ${notificationDeliveries} nd where nd.payment_id = ${payments.id} and nd.kind is not null)`,
      ),
    )
    .limit(50);
  for (const { id } of missing) if (await queueBookingNotifications(id)) result.queued++;

  const due = await db
    .select({ id: notificationDeliveries.id })
    .from(notificationDeliveries)
    .where(
      and(
        isNotNull(notificationDeliveries.kind),
        inArray(notificationDeliveries.status, ["QUEUED", "FAILED"]),
        lt(notificationDeliveries.attempts, MAX_ATTEMPTS),
        gte(notificationDeliveries.createdAt, new Date(now.getTime() - 7 * 86_400_000)),
        or(isNull(notificationDeliveries.lastAttemptAt), lt(notificationDeliveries.lastAttemptAt, new Date(now.getTime() - RETRY_BACKOFF_MS))),
      ),
    )
    .orderBy(notificationDeliveries.createdAt)
    .limit(50);
  for (const { id } of due) {
    const row = await claim(id);
    if (!row) continue;
    result.retried++;
    const outcome = await send(row);
    if (outcome.status === "SENT") result.sent++;
    else if (outcome.status === "FAILED") result.failed++;
  }
  return result;
}

/** Admin "Retry" of one FAILED or SKIPPED tracked delivery (never a SENT one). */
export async function retryDelivery(id: string): Promise<DeliveryResult | null> {
  const row = await claim(id, { force: true });
  return row ? send(row) : null;
}

/** Tracked deliveries of a booking, newest first (admin booking page). */
export async function bookingDeliveries(bookingId: string) {
  return db
    .select()
    .from(notificationDeliveries)
    .where(and(eq(notificationDeliveries.bookingId, bookingId), isNotNull(notificationDeliveries.kind)))
    .orderBy(desc(notificationDeliveries.createdAt));
}
