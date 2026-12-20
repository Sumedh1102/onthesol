import "server-only";
import { aliasedTable, and, asc, count, desc, eq, gt, gte, ilike, inArray, isNull, lte, or, sql, sum, type SQL } from "drizzle-orm";
import { db } from "@/server/db";
import { auditLogs, bookingEvents, bookings, cashRefunds, courtBlocks, courts, payments, sports, users, type BookingStatus, type PaymentStatus } from "@/server/db/schema";
import { hourMarks } from "@/lib/booking/rules";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "@/lib/audit";
import { addDays, DEFAULT_TIMEZONE, isValidISODate, nowMinutesInTz, rangesOverlap } from "@/lib/time";
import { bookingWindow, occupiesDate } from "@/server/services/bookings";
import { getBookingSettings, hoursOf } from "@/server/settings";

export const PAGE_SIZE = 25;

/** Bookings that hold their slot right now (paid, or unpaid with a running hold). */
const occupying = () =>
  or(inArray(bookings.status, ["PAID", "CONFIRMED"]), and(inArray(bookings.status, ["PENDING", "PAYMENT_INITIATED"]), or(isNull(bookings.holdExpiresAt), gt(bookings.holdExpiresAt, new Date()))));

/** The most recent payment of each booking (for the payment-status column). */
const latestPayment = db
  .selectDistinctOn([payments.bookingId], {
    bookingId: payments.bookingId,
    status: payments.status,
    refundStatus: payments.refundStatus,
    providerPaymentId: payments.providerPaymentId,
  })
  .from(payments)
  .orderBy(payments.bookingId, desc(payments.createdAt))
  .as("latest_payment");

/* ────────────────────────────────────────────────────────────────────────── */
/* Overview                                                                  */
/* ────────────────────────────────────────────────────────────────────────── */

export async function getOverview() {
  const settings = await getBookingSettings();
  const { today } = bookingWindow(settings);
  const nowMin = nowMinutesInTz(settings.timezone);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const confirmed = inArray(bookings.status, ["PAID", "CONFIRMED"]);

  const [[todayRow], [upcomingRow], [confirmed30], [pendingRow], [cancelled30], [revenue30], attention] = await Promise.all([
    // Playing today: hourly bookings for today and monthly rentals covering today (Mon–Sat).
    db.select({ n: count() }).from(bookings).where(and(confirmed, occupiesDate(today))),
    db
      .select({ n: count() })
      .from(bookings)
      .where(and(confirmed, eq(bookings.kind, "HOURLY"), or(gt(bookings.date, today), and(eq(bookings.date, today), gt(bookings.startMinute, nowMin))))),
    db.select({ n: count() }).from(bookings).where(and(confirmed, gte(bookings.confirmedAt, since))),
    db
      .select({ n: count() })
      .from(bookings)
      .where(and(inArray(bookings.status, ["PENDING", "PAYMENT_INITIATED"]), gt(bookings.holdExpiresAt, new Date()))),
    db.select({ n: count() }).from(bookings).where(and(inArray(bookings.status, ["CANCELLED", "REFUNDED"]), gte(bookings.cancelledAt, since))),
    db
      .select({ total: sum(payments.amount), n: count() })
      .from(payments)
      .where(and(eq(payments.status, "PAID"), gte(payments.paidAt, since))),
    db
      .select({ id: payments.id, receiptNumber: payments.receiptNumber, refundStatus: payments.refundStatus, failureReason: payments.failureReason, code: bookings.code })
      .from(payments)
      .leftJoin(bookings, eq(bookings.id, payments.bookingId))
      .where(or(eq(payments.refundStatus, "failed"), sql`${payments.failureReason} like '%needs review%'`))
      .limit(10),
  ]);

  const [todaySchedule, recent, monthly, unavailable] = await Promise.all([
    getScheduleForDate(today),
    listBookings({ page: 1, pageSize: 8 }),
    listBookings({ page: 1, pageSize: 8, type: "monthly", status: "active", current: today }),
    db
      .select({ name: courts.name, slug: courts.slug, status: courts.status })
      .from(courts)
      .where(sql`${courts.status} <> 'ACTIVE'`)
      .orderBy(asc(courts.sortOrder)),
  ]);
  return {
    today,
    stats: {
      today: todayRow?.n ?? 0,
      upcoming: upcomingRow?.n ?? 0,
      confirmed30: confirmed30?.n ?? 0,
      pendingPayments: pendingRow?.n ?? 0,
      cancelled30: cancelled30?.n ?? 0,
      revenue30: Number(revenue30?.total ?? 0),
      payments30: revenue30?.n ?? 0,
    },
    attention,
    schedule: todaySchedule,
    recent: recent.rows,
    /** Monthly rentals running now or starting later (paid, or held for payment). */
    monthly: monthly.rows,
    monthlyCount: monthly.total,
    unavailableCourts: unavailable,
  };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Schedules                                                                 */
/* ────────────────────────────────────────────────────────────────────────── */

export type ScheduleCell =
  | { kind: "free" }
  | { kind: "booking"; code: string; customer: string; status: BookingStatus; startMinute: number; endMinute: number; monthly: boolean }
  | { kind: "block"; type: "MAINTENANCE" | "BLOCKED"; reason: string | null };

/** Hour-by-hour grid (the booking hours) of every court on a date: bookings, holds and blocks. */
export async function getScheduleForDate(date: string, courtId?: string) {
  const courtRows = await db
    .select({ court: courts, sport: { slug: sports.slug, name: sports.name } })
    .from(courts)
    .innerJoin(sports, eq(sports.id, courts.sportId))
    .where(courtId ? eq(courts.id, courtId) : sql`${courts.status} <> 'INACTIVE'`)
    .orderBy(asc(sports.sortOrder), asc(courts.sortOrder));
  const ids = courtRows.map((r) => r.court.id);
  if (!ids.length) return { date, hours: [] as number[], courts: [] };
  const [dayBookings, dayBlocks] = await Promise.all([
    db
      .select({ courtId: bookings.courtId, code: bookings.code, customer: bookings.customerName, status: bookings.status, startMinute: bookings.startMinute, endMinute: bookings.endMinute, bookingKind: bookings.kind })
      .from(bookings)
      .where(and(occupiesDate(date), inArray(bookings.courtId, ids), occupying()))
      .orderBy(asc(bookings.startMinute)),
    db
      .select()
      .from(courtBlocks)
      .where(and(inArray(courtBlocks.courtId, ids), lte(courtBlocks.startDate, date), gte(courtBlocks.endDate, date))),
  ]);

  const hours = hourMarks(hoursOf(await getBookingSettings()));
  return {
    date,
    hours,
    courts: courtRows.map(({ court, sport }) => ({
      id: court.id,
      slug: court.slug,
      name: court.name,
      status: court.status,
      sport,
      bookingCount: dayBookings.filter((b) => b.courtId === court.id && (b.status === "PAID" || b.status === "CONFIRMED")).length,
      cells: hours.map<ScheduleCell>((h) => {
        if (court.status === "MAINTENANCE") return { kind: "block", type: "MAINTENANCE", reason: "Court in maintenance" };
        if (court.status === "COMING_SOON") return { kind: "block", type: "BLOCKED", reason: "Coming soon — not bookable yet" };
        const block = dayBlocks.find((b) => b.courtId === court.id && (b.startMinute === null || b.endMinute === null || rangesOverlap(h, h + 60, b.startMinute, b.endMinute)));
        if (block) return { kind: "block", type: block.type, reason: block.reason };
        const b = dayBookings.find((x) => x.courtId === court.id && rangesOverlap(h, h + 60, x.startMinute, x.endMinute));
        if (b) return { kind: "booking", code: b.code, customer: b.customer, status: b.status, startMinute: b.startMinute, endMinute: b.endMinute, monthly: b.bookingKind === "MONTHLY" };
        return { kind: "free" };
      }),
    })),
  };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Bookings                                                                  */
/* ────────────────────────────────────────────────────────────────────────── */

export type BookingFilters = {
  q?: string;
  /** confirmed | pending | cancelled | expired | active (confirmed or pending) */
  status?: string;
  sport?: string;
  /** hourly | monthly | monthly-1 | monthly-3 | monthly-6 | monthly-12 */
  type?: string;
  /** Bookings playing on or after `from` / on or before `to` (a monthly rental counts for its whole period). */
  from?: string;
  to?: string;
  /** Only bookings that haven't finished by this date. */
  current?: string;
  page?: number;
  pageSize?: number;
};

const STATUS_GROUPS: Record<string, BookingStatus[]> = {
  confirmed: ["PAID", "CONFIRMED"],
  pending: ["PENDING", "PAYMENT_INITIATED"],
  cancelled: ["CANCELLED", "REFUNDED"],
  expired: ["EXPIRED"],
  active: ["PAID", "CONFIRMED", "PENDING", "PAYMENT_INITIATED"],
};

export async function listBookings(f: BookingFilters) {
  const pageSize = f.pageSize ?? PAGE_SIZE;
  const page = Math.max(1, f.page ?? 1);
  const conds: (SQL | undefined)[] = [];
  const q = f.q?.trim();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const digits = q.replace(/\D/g, "");
    conds.push(
      or(
        ilike(bookings.code, like),
        ilike(bookings.customerName, like),
        ilike(bookings.customerEmail, like),
        digits.length >= 4 ? ilike(bookings.customerPhone, `%${digits}%`) : undefined,
      ),
    );
  }
  if (f.status && STATUS_GROUPS[f.status]) conds.push(inArray(bookings.status, STATUS_GROUPS[f.status]!));
  if (f.sport) conds.push(eq(sports.slug, f.sport));
  if (f.type === "hourly") conds.push(eq(bookings.kind, "HOURLY"));
  else if (f.type === "monthly") conds.push(eq(bookings.kind, "MONTHLY"));
  else if (/^monthly-(1|3|6|12)$/.test(f.type ?? "")) conds.push(and(eq(bookings.kind, "MONTHLY"), eq(bookings.planMonths, Number(f.type!.slice("monthly-".length)))));
  if (f.from) conds.push(gte(bookings.endDate, f.from));
  if (f.to) conds.push(lte(bookings.date, f.to));
  if (f.current) conds.push(gte(bookings.endDate, f.current));
  if (f.status === "active") conds.push(occupying());
  const where = and(...conds);

  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: bookings.id,
        code: bookings.code,
        customerName: bookings.customerName,
        customerPhone: bookings.customerPhone,
        customerEmail: bookings.customerEmail,
        date: bookings.date,
        endDate: bookings.endDate,
        kind: bookings.kind,
        planMonths: bookings.planMonths,
        startMinute: bookings.startMinute,
        endMinute: bookings.endMinute,
        status: bookings.status,
        total: bookings.total,
        discount: bookings.discount,
        offerName: bookings.offerName,
        holdExpiresAt: bookings.holdExpiresAt,
        createdAt: bookings.createdAt,
        court: courts.name,
        sport: sports.name,
        paymentStatus: latestPayment.status,
        refundStatus: latestPayment.refundStatus,
      })
      .from(bookings)
      .innerJoin(courts, eq(courts.id, bookings.courtId))
      .innerJoin(sports, eq(sports.id, bookings.sportId))
      .leftJoin(latestPayment, eq(latestPayment.bookingId, bookings.id))
      .where(where)
      .orderBy(...(f.current ? [asc(bookings.date), asc(bookings.startMinute)] : [desc(bookings.createdAt)]))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ n: count() })
      .from(bookings)
      .innerJoin(sports, eq(sports.id, bookings.sportId))
      .where(where),
  ]);
  return { rows, total: total?.n ?? 0, page, pageSize };
}

/** Every sport, for filters (sports come from the database; there is no fixed list). */
export async function listSportsAdmin() {
  return db.select({ slug: sports.slug, name: sports.name }).from(sports).orderBy(asc(sports.sortOrder), asc(sports.name));
}

export type BookingListRow = Awaited<ReturnType<typeof listBookings>>["rows"][number];

export async function getBookingDetail(code: string) {
  const [row] = await db
    .select({ booking: bookings, court: { id: courts.id, name: courts.name, slug: courts.slug }, sport: { name: sports.name, slug: sports.slug } })
    .from(bookings)
    .innerJoin(courts, eq(courts.id, bookings.courtId))
    .innerJoin(sports, eq(sports.id, bookings.sportId))
    .where(eq(bookings.code, code))
    .limit(1);
  if (!row) return null;
  const [paymentRows, events] = await Promise.all([
    db.select().from(payments).where(eq(payments.bookingId, row.booking.id)).orderBy(desc(payments.createdAt)),
    db
      .select({ id: bookingEvents.id, status: bookingEvents.status, note: bookingEvents.note, createdAt: bookingEvents.createdAt, actor: users.name })
      .from(bookingEvents)
      .leftJoin(users, eq(users.id, bookingEvents.actorId))
      .where(eq(bookingEvents.bookingId, row.booking.id))
      .orderBy(asc(bookingEvents.createdAt)),
  ]);
  const recordedBy = aliasedTable(users, "recorded_by");
  const completedBy = aliasedTable(users, "completed_by");
  const [cash] = await db
    .select({ refund: cashRefunds, recordedBy: recordedBy.name, completedBy: completedBy.name })
    .from(cashRefunds)
    .leftJoin(recordedBy, eq(recordedBy.id, cashRefunds.recordedById))
    .leftJoin(completedBy, eq(completedBy.id, cashRefunds.completedById))
    .where(eq(cashRefunds.bookingId, row.booking.id))
    .limit(1);
  // Who cancelled it: the actor of the (first) CANCELLED event.
  const cancelledBy = events.find((e) => e.status === "CANCELLED")?.actor ?? null;
  return { ...row, payments: paymentRows, events, cashRefund: cash ?? null, cancelledBy };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Courts                                                                    */
/* ────────────────────────────────────────────────────────────────────────── */

export async function listCourtsAdmin() {
  const settings = await getBookingSettings();
  const { today } = bookingWindow(settings);
  const rows = await db
    .select({ court: courts, sport: { slug: sports.slug, name: sports.name } })
    .from(courts)
    .innerJoin(sports, eq(sports.id, courts.sportId))
    .orderBy(asc(sports.sortOrder), asc(courts.sortOrder));
  const upcoming = await db
    .select({ courtId: bookings.courtId, n: count() })
    .from(bookings)
    .where(and(inArray(bookings.status, ["PAID", "CONFIRMED"]), gte(bookings.endDate, today), lte(bookings.date, addDays(today, 30))))
    .groupBy(bookings.courtId);
  const activeBlocks = await db
    .select({ courtId: courtBlocks.courtId, n: count() })
    .from(courtBlocks)
    .where(gte(courtBlocks.endDate, today))
    .groupBy(courtBlocks.courtId);
  return rows.map((r) => ({
    ...r,
    upcoming30: upcoming.find((u) => u.courtId === r.court.id)?.n ?? 0,
    blocks: activeBlocks.find((b) => b.courtId === r.court.id)?.n ?? 0,
  }));
}

export async function getCourtAdmin(slug: string) {
  const [row] = await db
    .select({ court: courts, sport: { slug: sports.slug, name: sports.name } })
    .from(courts)
    .innerJoin(sports, eq(sports.id, courts.sportId))
    .where(eq(courts.slug, slug))
    .limit(1);
  if (!row) return null;
  const settings = await getBookingSettings();
  const { today } = bookingWindow(settings);
  const blocks = await db
    .select({ block: courtBlocks, createdBy: users.name })
    .from(courtBlocks)
    .leftJoin(users, eq(users.id, courtBlocks.createdById))
    .where(and(eq(courtBlocks.courtId, row.court.id), gte(courtBlocks.endDate, today)))
    .orderBy(asc(courtBlocks.startDate), asc(courtBlocks.startMinute));
  return { ...row, blocks, today };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Payments                                                                  */
/* ────────────────────────────────────────────────────────────────────────── */

export async function listPayments(f: { q?: string; status?: string; page?: number }) {
  const page = Math.max(1, f.page ?? 1);
  const conds: (SQL | undefined)[] = [];
  const q = f.q?.trim();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(payments.receiptNumber, like), ilike(payments.providerOrderId, like), ilike(payments.providerPaymentId, like), ilike(payments.payerName, like), ilike(bookings.code, like)));
  }
  if (f.status === "refund-pending") conds.push(inArray(payments.refundStatus, ["requested", "pending"]));
  else if (f.status && ["CREATED", "INITIATED", "PAID", "FAILED", "REFUNDED"].includes(f.status)) conds.push(eq(payments.status, f.status as PaymentStatus));
  const where = and(...conds);
  const [rows, [total]] = await Promise.all([
    db
      .select({ payment: payments, bookingCode: bookings.code })
      .from(payments)
      .leftJoin(bookings, eq(bookings.id, payments.bookingId))
      .where(where)
      .orderBy(desc(payments.createdAt))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ n: count() }).from(payments).leftJoin(bookings, eq(bookings.id, payments.bookingId)).where(where),
  ]);
  return { rows, total: total?.n ?? 0, page, pageSize: PAGE_SIZE };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Activity log (ADMIN only — callers must have passed requireAdmin())       */
/* ────────────────────────────────────────────────────────────────────────── */

export type ActivityFilters = {
  q?: string;
  /** A user id, or "system" for events without a staff actor. */
  user?: string;
  /** ADMIN, SUPERVISOR or SYSTEM. */
  role?: string;
  action?: string;
  module?: string;
  /** Inclusive local (Asia/Kolkata) dates, YYYY-MM-DD. */
  from?: string;
  to?: string;
  page?: number;
};

export async function listActivity(f: ActivityFilters) {
  const page = Math.max(1, f.page ?? 1);
  const conds: (SQL | undefined)[] = [];
  const roleExpr = sql<string | null>`coalesce(${auditLogs.actorRole}, ${users.role}::text)`;
  const localDay = sql`((${auditLogs.createdAt} at time zone ${DEFAULT_TIMEZONE})::date)`;

  const q = f.q?.trim();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const byLabel = Object.entries(AUDIT_ACTIONS)
      .filter(([, label]) => label.toLowerCase().includes(q.toLowerCase()))
      .map(([action]) => action);
    conds.push(
      or(
        ilike(auditLogs.action, like),
        ilike(auditLogs.entityId, like),
        ilike(users.name, like),
        ilike(users.email, like),
        sql`${auditLogs.meta}::text ilike ${like}`,
        byLabel.length ? inArray(auditLogs.action, byLabel) : undefined,
      ),
    );
  }
  if (f.user === "system") conds.push(isNull(auditLogs.actorId));
  else if (f.user && /^[0-9a-f-]{36}$/i.test(f.user)) conds.push(eq(auditLogs.actorId, f.user));
  if (f.role === "SYSTEM") conds.push(isNull(auditLogs.actorId));
  else if (f.role === "ADMIN" || f.role === "SUPERVISOR") conds.push(sql`${roleExpr} = ${f.role}`);
  if (f.action) conds.push(eq(auditLogs.action, f.action));
  if (f.module && AUDIT_MODULES.some((m) => m.key === f.module)) conds.push(sql`${auditLogs.action} like ${`${f.module}.%`}`);
  if (f.from && isValidISODate(f.from)) conds.push(sql`${localDay} >= ${f.from}::date`);
  if (f.to && isValidISODate(f.to)) conds.push(sql`${localDay} <= ${f.to}::date`);
  const where = and(...conds);

  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: auditLogs.id,
        createdAt: auditLogs.createdAt,
        action: auditLogs.action,
        entity: auditLogs.entity,
        entityId: auditLogs.entityId,
        meta: auditLogs.meta,
        actorId: auditLogs.actorId,
        actorName: users.name,
        actorEmail: users.email,
        role: roleExpr,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(where)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ n: count() }).from(auditLogs).leftJoin(users, eq(users.id, auditLogs.actorId)).where(where),
  ]);
  return { rows, total: total?.n ?? 0, page, pageSize: PAGE_SIZE };
}
