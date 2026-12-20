import "server-only";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/server/db";
import { bookingEvents, bookings, cashRefunds, courtBlocks, courts, payments, settings as settingsTable, type CashRefundStatus, type CourtStatus, type Payment } from "@/server/db/schema";
import { describeHours, normalizeBookingHours, type BookingHours } from "@/lib/booking/rules";
import { formatDate, formatMoney, formatPeriod, formatTimeRange } from "@/lib/format";
import { addDays, diffDays, isValidISODate, rangesOverlap, todayInTz } from "@/lib/time";
import { NOTIFICATION_KIND } from "@/lib/receipt";
import { DEFAULT_BOOKING_SETTINGS } from "@/lib/settings-types";
import { sendCancellationNotice } from "@/server/notifications/booking";
import { audit } from "@/server/audit";
import { DomainError } from "@/server/errors";
import { refundPayment } from "@/server/payments/service";
import { getBookingSettings, hoursOf } from "@/server/settings";
import { bookingWindow, expireStaleHolds, lockCourt, transitionBooking } from "./bookings";

/* ────────────────────────────────────────────────────────────────────────── */
/* Cancellation                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

const ACTIVE_STATUSES = ["PENDING", "PAYMENT_INITIATED", "PAID", "CONFIRMED"];
const PAID_STATUSES = ["PAID", "CONFIRMED"];

/** The booking's latest verified (PAID) payment, if any. */
async function paidPaymentOf(conn: DbOrTx, bookingId: string): Promise<Payment | null> {
  const [paid] = await conn
    .select()
    .from(payments)
    .where(and(eq(payments.bookingId, bookingId), eq(payments.status, "PAID")))
    .orderBy(desc(payments.paidAt))
    .limit(1);
  return paid ?? null;
}

/**
 * Cancels an unpaid booking (a hold whose customer hasn't paid). Paid and confirmed bookings are
 * refused here, whoever asks: an administrator cancels those with `cancelPaidBooking`, which
 * records the cash refund. The slot is free again as soon as the status is CANCELLED.
 */
export async function cancelBooking(bookingId: string, opts: { reason: string; actorId: string }) {
  const code = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update");
    if (!locked) throw new DomainError("Booking not found.", "NOT_FOUND", 404);
    if (!ACTIVE_STATUSES.includes(locked.status)) throw new DomainError("Only active bookings can be cancelled.", "CONFLICT", 409);
    if (PAID_STATUSES.includes(locked.status) || (await paidPaymentOf(tx, locked.id))) {
      throw new DomainError("This booking has been paid. Only an administrator can cancel it, and the refund is recorded as a cash refund.", "FORBIDDEN", 403);
    }
    await transitionBooking(tx, locked.id, "CANCELLED", {
      note: opts.reason,
      actorId: opts.actorId,
      patch: { cancelledAt: new Date(), cancelReason: opts.reason.slice(0, 300), holdExpiresAt: null },
    });
    return locked.code;
  });
  await audit(opts.actorId, "booking.cancel", "booking", bookingId, { code, reason: opts.reason });
  return code;
}

export type CashRefundInput = {
  reason: string;
  /** Amount to hand back in cash (paise): at most the amount paid. */
  amount: number;
  status: CashRefundStatus;
  /** Day the cash was handed over (YYYY-MM-DD, Asia/Kolkata); required when COMPLETED. */
  refundedOn: string | null;
  notes: string | null;
  actorId: string;
};

/** Checks a cash refund against the original payment; returns the refund date to store. */
function checkCashRefund(input: Pick<CashRefundInput, "amount" | "status" | "refundedOn">, paid: Payment, today: string): string | null {
  if (!Number.isInteger(input.amount) || input.amount < 100) throw new DomainError("Enter a refund amount of at least ₹1.");
  if (input.amount > paid.amount) throw new DomainError(`The refund can't be more than the ${formatMoney(paid.amount)} the customer paid.`);
  if (paid.refundStatus && paid.refundStatus !== "failed") throw new DomainError("This payment already has a Razorpay refund, so no cash refund can be recorded.", "CONFLICT", 409);
  if (input.status === "PENDING") return null;
  return checkRefundDate(input.refundedOn, paid.paidAt, today);
}

function checkRefundDate(refundedOn: string | null, paidAt: Date | null, today: string): string {
  if (!refundedOn || !isValidISODate(refundedOn)) throw new DomainError("Enter the date the cash was handed to the customer.");
  if (refundedOn > today) throw new DomainError("The refund date can't be in the future. Record it as pending until the cash has been handed over.");
  if (paidAt && refundedOn < todayInTz(DEFAULT_BOOKING_SETTINGS.timezone, paidAt)) throw new DomainError("The refund date can't be before the customer paid.");
  return refundedOn;
}

const refundNote = (amount: number, status: CashRefundStatus, refundedOn: string | null) =>
  status === "COMPLETED" ? `cash refund of ${formatMoney(amount)} handed over${refundedOn ? ` on ${formatDate(refundedOn, "medium")}` : ""}` : `cash refund of ${formatMoney(amount)} pending`;

/**
 * Cancels a paid, confirmed booking and records its refund as a cash refund (administrators
 * only; the action checks the permission). Nothing is sent to Razorpay: the original payment
 * stays PAID exactly as Razorpay reported it, and the cash refund is stored separately in
 * `cash_refunds` (PENDING until the cash is handed over, or COMPLETED straight away). The
 * booking becomes CANCELLED — kept for the records, and no longer occupying its slot — and the
 * customer is emailed. The booking row lock serialises concurrent cancellations.
 */
export async function cancelPaidBooking(bookingId: string, input: CashRefundInput) {
  const today = todayInTz(DEFAULT_BOOKING_SETTINGS.timezone);
  const result = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update");
    if (!locked) throw new DomainError("Booking not found.", "NOT_FOUND", 404);
    if (!PAID_STATUSES.includes(locked.status)) throw new DomainError("Only paid, confirmed bookings can be cancelled with a cash refund.", "CONFLICT", 409);
    const paid = await paidPaymentOf(tx, locked.id);
    if (!paid) throw new DomainError("This booking has no verified payment, so there is nothing to refund.", "CONFLICT", 409);
    const refundedOn = checkCashRefund(input, paid, today);
    const now = new Date();
    await transitionBooking(tx, locked.id, "CANCELLED", {
      note: `${input.reason} · ${refundNote(input.amount, input.status, refundedOn)}`,
      actorId: input.actorId,
      patch: { cancelledAt: now, cancelReason: input.reason.slice(0, 300), holdExpiresAt: null },
    });
    const [refund] = await tx
      .insert(cashRefunds)
      .values({
        bookingId: locked.id,
        paymentId: paid.id,
        originalPaymentReference: paid.providerPaymentId,
        originalAmount: paid.amount,
        amount: input.amount,
        method: "CASH",
        status: input.status,
        refundedOn,
        reason: input.reason.slice(0, 300),
        notes: input.notes,
        recordedById: input.actorId,
        ...(input.status === "COMPLETED" ? { completedById: input.actorId, completedAt: now } : {}),
      })
      .returning();
    await audit(
      input.actorId,
      "booking.cancel_cash_refund",
      "booking",
      locked.id,
      { code: locked.code, reason: input.reason, refundAmount: input.amount, refundStatus: input.status, refundedOn, paymentId: paid.providerPaymentId },
      tx,
    );
    return { code: locked.code, refund: refund! };
  });
  await sendCancellationNotice(result.refund.id, NOTIFICATION_KIND.bookingCancelled);
  return result;
}

/**
 * Records a cash refund for a paid booking that was cancelled earlier without one (no Razorpay
 * refund, no cash refund yet). The customer gets the same cancellation notice.
 */
export async function recordCashRefund(bookingId: string, input: CashRefundInput) {
  const today = todayInTz(DEFAULT_BOOKING_SETTINGS.timezone);
  const result = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update");
    if (!locked) throw new DomainError("Booking not found.", "NOT_FOUND", 404);
    if (locked.status !== "CANCELLED") throw new DomainError("Cancel the booking first; a cash refund is recorded when it is cancelled.", "CONFLICT", 409);
    const [existing] = await tx.select({ id: cashRefunds.id }).from(cashRefunds).where(eq(cashRefunds.bookingId, locked.id)).limit(1);
    if (existing) throw new DomainError("A cash refund has already been recorded for this booking.", "CONFLICT", 409);
    const paid = await paidPaymentOf(tx, locked.id);
    if (!paid) throw new DomainError("This booking has no verified payment, so there is nothing to refund.", "CONFLICT", 409);
    const refundedOn = checkCashRefund(input, paid, today);
    const now = new Date();
    const [refund] = await tx
      .insert(cashRefunds)
      .values({
        bookingId: locked.id,
        paymentId: paid.id,
        originalPaymentReference: paid.providerPaymentId,
        originalAmount: paid.amount,
        amount: input.amount,
        method: "CASH",
        status: input.status,
        refundedOn,
        reason: input.reason.slice(0, 300),
        notes: input.notes,
        recordedById: input.actorId,
        ...(input.status === "COMPLETED" ? { completedById: input.actorId, completedAt: now } : {}),
      })
      .returning();
    await tx.insert(bookingEvents).values({ bookingId: locked.id, status: "CANCELLED", note: `Recorded: ${refundNote(input.amount, input.status, refundedOn)}`.slice(0, 300), actorId: input.actorId });
    await audit(input.actorId, "booking.cash_refund_recorded", "booking", locked.id, { code: locked.code, reason: input.reason, refundAmount: input.amount, refundStatus: input.status, refundedOn }, tx);
    return { code: locked.code, refund: refund! };
  });
  await sendCancellationNotice(result.refund.id, NOTIFICATION_KIND.bookingCancelled);
  return result;
}

/**
 * Marks a pending cash refund as handed over to the customer (administrators only). Only a
 * PENDING refund can be completed, once; the customer is emailed.
 */
export async function completeCashRefund(bookingId: string, input: { refundedOn: string | null; notes: string | null; actorId: string }) {
  const today = todayInTz(DEFAULT_BOOKING_SETTINGS.timezone);
  const result = await db.transaction(async (tx) => {
    const [refund] = await tx.select().from(cashRefunds).where(eq(cashRefunds.bookingId, bookingId)).for("update");
    if (!refund) throw new DomainError("No cash refund has been recorded for this booking.", "NOT_FOUND", 404);
    if (refund.status !== "PENDING") throw new DomainError("This cash refund has already been marked as handed over.", "CONFLICT", 409);
    const [paid] = refund.paymentId ? await tx.select({ paidAt: payments.paidAt }).from(payments).where(eq(payments.id, refund.paymentId)).limit(1) : [];
    const refundedOn = checkRefundDate(input.refundedOn, paid?.paidAt ?? null, today);
    const now = new Date();
    const notes = input.notes ? (refund.notes ? `${refund.notes}\n${input.notes}` : input.notes) : refund.notes;
    const [updated] = await tx
      .update(cashRefunds)
      .set({ status: "COMPLETED", refundedOn, completedAt: now, completedById: input.actorId, notes })
      .where(and(eq(cashRefunds.id, refund.id), eq(cashRefunds.status, "PENDING")))
      .returning();
    const [booking] = await tx.select({ code: bookings.code }).from(bookings).where(eq(bookings.id, bookingId)).limit(1);
    await tx.insert(bookingEvents).values({ bookingId, status: "CANCELLED", note: `Cash refund of ${formatMoney(refund.amount)} handed over on ${formatDate(refundedOn, "medium")}`, actorId: input.actorId });
    await audit(input.actorId, "booking.cash_refund_completed", "booking", bookingId, { code: booking?.code, refundAmount: refund.amount, refundedOn }, tx);
    return { code: booking!.code, refund: updated! };
  });
  await sendCancellationNotice(result.refund.id, NOTIFICATION_KIND.cashRefundCompleted);
  return result;
}

/**
 * Refunds the paid payment of a booking that is no longer active through Razorpay (e.g. a
 * payment that arrived after its hold expired). Never for a booking with a cash refund: that
 * customer is refunded in cash, and a second refund would pay them twice.
 */
export async function refundCancelledBooking(bookingId: string, opts: { reason: string; actorId: string }) {
  const [cash] = await db.select({ id: cashRefunds.id }).from(cashRefunds).where(eq(cashRefunds.bookingId, bookingId)).limit(1);
  if (cash) throw new DomainError("This booking is refunded in cash, so it can't also be refunded through Razorpay.", "CONFLICT", 409);
  const [booking] = await db.select({ code: bookings.code, status: bookings.status }).from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!booking) throw new DomainError("Booking not found.", "NOT_FOUND", 404);
  if (ACTIVE_STATUSES.includes(booking.status)) throw new DomainError("This booking is still active. Cancel it first.", "CONFLICT", 409);
  const paid = await paidPaymentOf(db, bookingId);
  if (!paid) throw new DomainError("There is no paid payment to refund for this booking.", "CONFLICT", 409);
  await refundPayment(paid.id, { reason: opts.reason, actorId: opts.actorId, cancelBooking: true });
  await audit(opts.actorId, "booking.refund", "booking", bookingId, { reason: opts.reason });
  return booking.code;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Court blocks                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

export type BlockInput = {
  courtId: string;
  type: "MAINTENANCE" | "BLOCKED";
  startDate: string;
  endDate: string;
  /** Both null = the whole day. */
  startMinute: number | null;
  endMinute: number | null;
  reason: string;
};

/**
 * Closes a court for maintenance or another reason. Refuses to cover existing bookings: those
 * must be cancelled (and refunded) explicitly first, so a block never silently overrides a
 * paid reservation.
 */
export async function createBlock(input: BlockInput, actorId: string) {
  const settings = await getBookingSettings();
  const { today } = bookingWindow(settings);
  if (!isValidISODate(input.startDate) || !isValidISODate(input.endDate)) throw new DomainError("Choose valid dates.");
  if (input.startDate < today) throw new DomainError("Blocks can't start in the past.");
  if (input.endDate < input.startDate) throw new DomainError("The end date must be on or after the start date.");
  if (diffDays(input.startDate, input.endDate) > 365) throw new DomainError("A block can cover at most one year.");
  const wholeDay = input.startMinute === null || input.endMinute === null;
  if (!wholeDay) {
    const s = input.startMinute!;
    const e = input.endMinute!;
    const hours = hoursOf(settings);
    if (s < hours.openMinute || e > hours.closeMinute || e <= s || s % 60 !== 0 || e % 60 !== 0) {
      throw new DomainError(`Choose whole hours within the booking hours (${describeHours(hours)}), with the end after the start.`);
    }
  }

  const block = await db.transaction(async (tx) => {
    const { court } = await lockCourt(tx, input.courtId);
    await expireStaleHolds(tx, { courtId: court.id });
    const active = await tx
      .select({ code: bookings.code, kind: bookings.kind, date: bookings.date, endDate: bookings.endDate, startMinute: bookings.startMinute, endMinute: bookings.endMinute })
      .from(bookings)
      .where(
        and(
          eq(bookings.courtId, court.id),
          // Any booking playing on a day of the block: hourly bookings on those dates, and
          // monthly rentals with a Monday–Saturday inside it.
          sql`${bookings.days} && datemultirange(daterange(${input.startDate}::date, ${input.endDate}::date, '[]'))`,
          or(
            inArray(bookings.status, ["PAID", "CONFIRMED"]),
            and(inArray(bookings.status, ["PENDING", "PAYMENT_INITIATED"]), or(isNull(bookings.holdExpiresAt), gt(bookings.holdExpiresAt, new Date()))),
          ),
        ),
      )
      .orderBy(asc(bookings.date), asc(bookings.startMinute));
    const conflicts = wholeDay ? active : active.filter((b) => rangesOverlap(b.startMinute, b.endMinute, input.startMinute!, input.endMinute!));
    if (conflicts.length) {
      const list = conflicts
        .slice(0, 3)
        .map((b) => `${b.code} (${b.kind === "MONTHLY" ? `monthly rental, ${formatPeriod(b.date, b.endDate)}` : formatDate(b.date, "dayMonth")}, ${formatTimeRange(b.startMinute, b.endMinute)})`)
        .join(", ");
      throw new DomainError(
        `${court.name} has ${conflicts.length} booking${conflicts.length === 1 ? "" : "s"} in that period: ${list}${conflicts.length > 3 ? ", …" : ""}. Cancel ${conflicts.length === 1 ? "it" : "them"} first.`,
        "CONFLICT",
        409,
      );
    }
    const [row] = await tx
      .insert(courtBlocks)
      .values({
        courtId: court.id,
        type: input.type,
        startDate: input.startDate,
        endDate: input.endDate,
        startMinute: wholeDay ? null : input.startMinute,
        endMinute: wholeDay ? null : input.endMinute,
        reason: input.reason.slice(0, 200) || null,
        createdById: actorId,
      })
      .returning();
    return row!;
  });
  await audit(actorId, "court.block", "court", input.courtId, { blockId: block.id, ...input });
  return block;
}

export async function deleteBlock(blockId: string, actorId: string) {
  const [row] = await db.delete(courtBlocks).where(eq(courtBlocks.id, blockId)).returning();
  if (!row) throw new DomainError("That block no longer exists.", "NOT_FOUND", 404);
  await audit(actorId, "court.unblock", "court", row.courtId, { blockId, startDate: row.startDate, endDate: row.endDate });
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Courts                                                                    */
/* ────────────────────────────────────────────────────────────────────────── */

export type CourtPatch = {
  description: string | null;
  surface: string | null;
  status: CourtStatus;
  /** Hourly rate (minor units): every hour costs this. The legacy price_2h / longer_prices columns are left as they are. */
  price1h: number;
  monthlyPrice1m: number | null;
  monthlyPrice3m: number | null;
  monthlyPrice6m: number | null;
  monthlyPrice12m: number | null;
};

/**
 * Updates a court's status, copy and rate card. New prices apply to bookings made from now on
 * (the booking service reads them when it holds a slot); existing bookings keep the amount
 * that was charged.
 */
export async function updateCourt(courtId: string, patch: CourtPatch, actorId: string) {
  if (patch.price1h < 100) throw new DomainError("The hourly rate must be at least ₹1 (online payments can't be smaller).");
  const [before] = await db.select().from(courts).where(eq(courts.id, courtId)).limit(1);
  if (!before) throw new DomainError("Court not found.", "NOT_FOUND", 404);
  const [row] = await db.update(courts).set(patch).where(eq(courts.id, courtId)).returning();
  if (!row) throw new DomainError("Court not found.", "NOT_FOUND", 404);

  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const changed = (keys: (keyof CourtPatch)[]) => Object.fromEntries(keys.filter((k) => !same(before[k], patch[k])).map((k) => [k, { from: before[k], to: patch[k] }]));
  const hourly = changed(["price1h"]);
  const monthly = changed(["monthlyPrice1m", "monthlyPrice3m", "monthlyPrice6m", "monthlyPrice12m"]);
  const who = { court: before.name };
  await audit(actorId, "court.update", "court", courtId, { ...who, ...patch });
  if (Object.keys(hourly).length) await audit(actorId, "court.price_hourly_changed", "court", courtId, { ...who, ...hourly });
  if (Object.keys(monthly).length) await audit(actorId, "court.price_monthly_changed", "court", courtId, { ...who, ...monthly });
  if (before.status !== patch.status) await audit(actorId, "court.status_changed", "court", courtId, { ...who, from: before.status, to: patch.status });
  return row;
}

/** Upcoming active bookings on a court (shown before taking it out of service). */
export async function upcomingBookingCount(courtId: string) {
  const settings = await getBookingSettings();
  const { today } = bookingWindow(settings);
  const rows = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.courtId, courtId), gte(bookings.endDate, today), lte(bookings.date, addDays(today, 400)), inArray(bookings.status, ["PAID", "CONFIRMED"])));
  return rows.length;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Booking hours                                                             */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Changes the daily booking window (stored in the `booking` settings row, which the database
 * trigger reads too). Applies to new bookings only: existing bookings outside the new hours
 * stay valid, and are reported so the facility can contact those customers.
 */
export async function updateBookingHours(hours: BookingHours, actorId: string) {
  const normalized = normalizeBookingHours(hours);
  if (normalized.openMinute !== hours.openMinute || normalized.closeMinute !== hours.closeMinute) {
    throw new DomainError("Choose whole hours, with closing at least one hour after opening.");
  }
  const settings = await getBookingSettings();
  const { today } = bookingWindow(settings);
  const outside = await db
    .select({ code: bookings.code })
    .from(bookings)
    .where(
      and(
        gte(bookings.endDate, today),
        inArray(bookings.status, ["PAID", "CONFIRMED"]),
        or(lt(bookings.startMinute, normalized.openMinute), gt(bookings.endMinute, normalized.closeMinute)),
      ),
    );
  await db
    .insert(settingsTable)
    .values({ key: "booking", value: normalized, updatedById: actorId })
    .onConflictDoUpdate({ target: settingsTable.key, set: { value: sql`${settingsTable.value} || ${JSON.stringify(normalized)}::jsonb`, updatedById: actorId } });
  await audit(actorId, "settings.booking_hours", "settings", "booking", { ...normalized, outside: outside.length });
  return { hours: normalized, outsideCodes: outside.map((b) => b.code) };
}
