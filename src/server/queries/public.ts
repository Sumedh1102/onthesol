import "server-only";
import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { bookings, cashRefunds, courts, payments, sports } from "@/server/db/schema";
import { verifyBookingAccess } from "@/server/security";
import type { MonthlyPrices, RateCardCourt } from "@/lib/pricing";
import { getBookingSettings, hoursOf } from "@/server/settings";
import { bookingWindow, getCourtSnapshots, loadCourts } from "@/server/services/bookings";
import { paymentsEnabled } from "@/server/payments/service";

export type PublicCourt = RateCardCourt & {
  description: string | null;
  /** Live: free one-hour slots left today and the next free slot. */
  freeToday: number;
  /** One-hour slots today that haven't started yet (free or not). */
  remainingToday: number;
  next: { date: string; startMinute: number } | null;
};

export type PublicSport = {
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  /** Courts listed on the website (including "coming soon" ones). */
  courtCount: number;
  /** Courts customers can book now (ACTIVE). */
  bookableCount: number;
  /** Courts listed as coming soon. */
  comingSoonCount: number;
  /**
   * No court of this sport is open (none set up yet, or all coming soon):
   * the sport is shown with a "Coming soon" badge and can't be booked.
   */
  comingSoon: boolean;
};

/**
 * Everything the home page and the sport booking pages need: the sports and courts (rate card + live availability), the
 * booking window and hours. Sports come from the database, so adding one in the database adds
 * it to the site — nothing assumes a fixed number of sports.
 */
export async function getHomeData() {
  const [rows, snapshots, settings, sportRows] = await Promise.all([
    loadCourts(db),
    getCourtSnapshots(),
    getBookingSettings(),
    db
      .select({ slug: sports.slug, name: sports.name, tagline: sports.tagline, description: sports.description })
      .from(sports)
      .where(eq(sports.isActive, true))
      .orderBy(asc(sports.sortOrder), asc(sports.name)),
  ]);
  const courtList: PublicCourt[] = rows.map(({ court, sport }) => {
    const snap = snapshots.get(court.id);
    const monthly: MonthlyPrices = {
      monthlyPrice1m: court.monthlyPrice1m,
      monthlyPrice3m: court.monthlyPrice3m,
      monthlyPrice6m: court.monthlyPrice6m,
      monthlyPrice12m: court.monthlyPrice12m,
    };
    return {
      id: court.id,
      slug: court.slug,
      name: court.name,
      description: court.description,
      surface: court.surface,
      status: court.status,
      price1h: court.price1h,
      monthly,
      sport: { slug: sport.slug, name: sport.name },
      freeToday: snap?.freeToday ?? 0,
      remainingToday: snap?.remainingToday ?? 0,
      next: snap?.next ?? null,
    };
  });
  // Every active sport is listed. A sport without an open court (no courts configured yet, or
  // only "coming soon" ones) is shown as coming soon — no court count or price is invented.
  const sportList: PublicSport[] = sportRows.map((s) => {
    const list = courtList.filter((c) => c.sport.slug === s.slug);
    const open = list.filter((c) => c.status === "ACTIVE" || c.status === "MAINTENANCE").length;
    return {
      ...s,
      courtCount: list.length,
      bookableCount: list.filter((c) => c.status === "ACTIVE").length,
      comingSoonCount: list.filter((c) => c.status === "COMING_SOON").length,
      comingSoon: open === 0,
    };
  });
  return {
    sports: sportList,
    courts: courtList,
    window: bookingWindow(settings),
    holdMinutes: settings.holdMinutes,
    hours: hoursOf(settings),
    paymentsEnabled: paymentsEnabled(),
  };
}

/** A booking for its customer: requires the signed access token from the booking link. */
export async function findCustomerBooking(code: string, token: string | null | undefined) {
  if (!verifyBookingAccess(code, token)) return null;
  const [row] = await db
    .select({ booking: bookings, court: { name: courts.name, slug: courts.slug, surface: courts.surface }, sport: { name: sports.name, slug: sports.slug } })
    .from(bookings)
    .innerJoin(courts, eq(courts.id, bookings.courtId))
    .innerJoin(sports, eq(sports.id, bookings.sportId))
    .where(eq(bookings.code, code))
    .limit(1);
  if (!row) return null;
  const [payment] = await db
    .select({
      receiptNumber: payments.receiptNumber,
      status: payments.status,
      amount: payments.amount,
      providerPaymentId: payments.providerPaymentId,
      paidAt: payments.paidAt,
      refundStatus: payments.refundStatus,
      refundReference: payments.refundReference,
    })
    .from(payments)
    .where(eq(payments.bookingId, row.booking.id))
    .orderBy(desc(payments.createdAt))
    .limit(1);
  const [cashRefund] = await db
    .select({ amount: cashRefunds.amount, status: cashRefunds.status, refundedOn: cashRefunds.refundedOn })
    .from(cashRefunds)
    .where(eq(cashRefunds.bookingId, row.booking.id))
    .limit(1);
  return { ...row, payment: payment ?? null, cashRefund: cashRefund ?? null };
}
