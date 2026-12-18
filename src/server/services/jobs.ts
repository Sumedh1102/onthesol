import "server-only";
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { bookings, courts, rateLimits, sessions } from "@/server/db/schema";
import { formatTimeRange } from "@/lib/format";
import { bookingDateLabel, bookingTimeLabel } from "@/lib/booking/describe";
import { site } from "@/content/site";
import { sendEmail } from "@/server/email";
import { bookingReceiptPath, reconcilePayments } from "@/server/payments/service";
import { retryBookingNotifications } from "@/server/notifications/booking";
import { getSetting } from "@/server/settings";
import { expireStaleHolds } from "./bookings";

/** Idempotent housekeeping, reconciliation and reminders. Safe to run as often as every few minutes. */
export async function runScheduledJobs() {
  const notif = await getSetting("notifications");
  const result = { expiredHolds: 0, payments: { checked: 0, confirmed: 0, refundsUpdated: 0, errors: 0 }, bookingReminders: 0, notifications: { queued: 0, retried: 0, sent: 0, failed: 0 } };

  result.expiredHolds = await expireStaleHolds(db);
  result.payments = await reconcilePayments();
  // Receipt / owner emails that failed (or were never queued) are retried here.
  result.notifications = await retryBookingNotifications();

  if (notif.bookingReminderHours > 0) {
    const startAt = sql`((${bookings.date} + make_interval(mins => ${bookings.startMinute}::int)) AT TIME ZONE 'Asia/Kolkata')`;
    const due = await db
      .select({ b: bookings, court: courts.name })
      .from(bookings)
      .innerJoin(courts, eq(courts.id, bookings.courtId))
      .where(
        and(
          eq(bookings.status, "CONFIRMED"),
          isNull(bookings.reminderSentAt),
          sql`${startAt} > now()`,
          sql`${startAt} <= now() + make_interval(hours => ${notif.bookingReminderHours}::int)`,
        ),
      )
      .limit(200);
    for (const { b, court } of due) {
      // Claim first so overlapping runs never send the same reminder twice.
      const [claimed] = await db
        .update(bookings)
        .set({ reminderSentAt: new Date() })
        .where(and(eq(bookings.id, b.id), isNull(bookings.reminderSentAt)))
        .returning({ id: bookings.id });
      if (!claimed) continue;
      await sendEmail({
        to: b.customerEmail,
        subject: `Reminder · ${court} at ${formatTimeRange(b.startMinute, b.endMinute)}`,
        text: `Hi ${b.customerName},\n\nThis is a reminder of your booking ${b.code}: ${court}, ${bookingDateLabel(b, "long")}, ${bookingTimeLabel(b)}.\n\nBooking details: ${site.url}${bookingReceiptPath(b.code)}\n\n${site.name}`,
      });
      result.bookingReminders++;
    }
  }

  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await db.delete(rateLimits).where(lt(rateLimits.resetAt, new Date()));
  return result;
}
