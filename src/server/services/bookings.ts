import "server-only";
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { db, type DbOrTx, type Transaction } from "@/server/db";
import { bookingEvents, bookings, courtBlocks, courts, sports, type Booking, type BookingStatus, type Court } from "@/server/db/schema";
import { computeAvailability, priceForDuration, type BlockRange, type CourtForAvailability, type OccupiedRange } from "@/lib/booking/engine";
import { checkSlotRules, isDuration, slotLabel, slotsOf, type Duration } from "@/lib/booking/rules";
import {
  isMonthlyPlan,
  MONTHLY_PLANS,
  MONTHLY_SLOT_MINUTES,
  monthlyPlanPrice,
  monthlyStartError,
  rangeHasRentalDay,
  rentalDays,
  rentalPeriod,
  upcomingMonthlyWindow,
} from "@/lib/booking/monthly";
import type { BookingSettings } from "@/lib/settings-types";
import { addDays, isValidISODate, nowMinutesInTz, rangesOverlap, todayInTz } from "@/lib/time";
import { formatDate, formatMoney, formatPeriod, formatTimeRange } from "@/lib/format";
import { audit } from "@/server/audit";
import { getBookingSettings, hoursOf } from "@/server/settings";
import { bookingRuleViolation, DomainError, isExclusionViolation, isUniqueViolation } from "@/server/errors";
import { randomCode } from "@/server/security";
import { applicableOffers, quoteBooking, type OfferSummary, type PriceQuote } from "@/lib/offers";
import { liveOffersOn } from "@/server/services/offers";

/* ────────────────────────────────────────────────────────────────────────── */
/* Courts                                                                    */
/* ────────────────────────────────────────────────────────────────────────── */

export type CourtRow = { court: Court; sport: { id: string; slug: string; name: string; isActive: boolean } };

/** Courts open to the public (not INACTIVE, sport active), in display order. */
export async function loadCourts(conn: DbOrTx, filter: { sportSlug?: string; courtId?: string; courtSlug?: string } = {}): Promise<CourtRow[]> {
  return conn
    .select({ court: courts, sport: { id: sports.id, slug: sports.slug, name: sports.name, isActive: sports.isActive } })
    .from(courts)
    .innerJoin(sports, eq(sports.id, courts.sportId))
    .where(
      and(
        ne(courts.status, "INACTIVE"),
        eq(sports.isActive, true),
        filter.sportSlug ? eq(sports.slug, filter.sportSlug) : undefined,
        filter.courtId ? eq(courts.id, filter.courtId) : undefined,
        filter.courtSlug ? eq(courts.slug, filter.courtSlug) : undefined,
      ),
    )
    .orderBy(asc(sports.sortOrder), asc(courts.sortOrder), asc(courts.name));
}

function engineCourt(row: CourtRow): CourtForAvailability {
  return {
    id: row.court.id,
    slug: row.court.slug,
    name: row.court.name,
    sportSlug: row.sport.slug,
    status: row.court.status,
    price1h: row.court.price1h,
    price2h: row.court.price2h,
    longerPrices: row.court.longerPrices,
  };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Occupancy                                                                 */
/* ────────────────────────────────────────────────────────────────────────── */

/** A booking occupies its slot when paid/confirmed, or while its unpaid hold is still running. */
function occupyingFilter(now: Date) {
  return or(
    inArray(bookings.status, ["PAID", "CONFIRMED"]),
    and(inArray(bookings.status, ["PENDING", "PAYMENT_INITIATED"]), or(isNull(bookings.holdExpiresAt), gt(bookings.holdExpiresAt, now))),
  );
}

/** Bookings that occupy `date` (an hourly booking that day, or a monthly rental covering it). */
export function occupiesDate(date: string) {
  return sql`${bookings.days} @> ${date}::date`;
}

/** Bookings sharing at least one rental day (Monday–Saturday) with the period. */
function overlapsRentalPeriod(startDate: string, endDate: string) {
  return sql`${bookings.days} && booking_days(${startDate}::date, ${endDate}::date, true)`;
}

/** Active bookings and closures for courts on one date. */
async function loadDay(conn: DbOrTx, date: string, courtIds: string[], opts: { excludeBookingId?: string } = {}) {
  if (!courtIds.length) return { bookings: [] as OccupiedRange[], blocks: [] as BlockRange[] };
  const now = new Date();
  const [rows, blockRows] = await Promise.all([
    conn
      .select({ id: bookings.id, courtId: bookings.courtId, startMinute: bookings.startMinute, endMinute: bookings.endMinute, status: bookings.status })
      .from(bookings)
      .where(and(occupiesDate(date), inArray(bookings.courtId, courtIds), occupyingFilter(now))),
    conn
      .select({ courtId: courtBlocks.courtId, type: courtBlocks.type, startMinute: courtBlocks.startMinute, endMinute: courtBlocks.endMinute, reason: courtBlocks.reason })
      .from(courtBlocks)
      .where(and(inArray(courtBlocks.courtId, courtIds), lte(courtBlocks.startDate, date), gte(courtBlocks.endDate, date))),
  ]);
  return {
    bookings: rows
      .filter((b) => b.id !== opts.excludeBookingId)
      .map<OccupiedRange>((b) => ({ courtId: b.courtId, startMinute: b.startMinute, endMinute: b.endMinute, held: b.status === "PENDING" || b.status === "PAYMENT_INITIATED" })),
    blocks: blockRows as BlockRange[],
  };
}

/**
 * Everything that occupies time on the courts during a monthly rental period: active bookings
 * (hourly or monthly) on any of its Monday–Saturday days, and closures touching those days.
 */
async function loadPeriod(conn: DbOrTx, startDate: string, endDate: string, courtIds: string[]) {
  if (!courtIds.length) return { bookings: [] as (OccupiedRange & { date: string; endDate: string; kind: string })[], blocks: [] as BlockRange[] };
  const now = new Date();
  const [rows, blockRows] = await Promise.all([
    conn
      .select({ courtId: bookings.courtId, date: bookings.date, endDate: bookings.endDate, kind: bookings.kind, startMinute: bookings.startMinute, endMinute: bookings.endMinute, status: bookings.status })
      .from(bookings)
      .where(and(overlapsRentalPeriod(startDate, endDate), inArray(bookings.courtId, courtIds), occupyingFilter(now)))
      .orderBy(asc(bookings.date), asc(bookings.startMinute)),
    conn
      .select({ courtId: courtBlocks.courtId, type: courtBlocks.type, startDate: courtBlocks.startDate, endDate: courtBlocks.endDate, startMinute: courtBlocks.startMinute, endMinute: courtBlocks.endMinute, reason: courtBlocks.reason })
      .from(courtBlocks)
      .where(and(inArray(courtBlocks.courtId, courtIds), lte(courtBlocks.startDate, endDate), gte(courtBlocks.endDate, startDate))),
  ]);
  return {
    bookings: rows.map((b) => ({ ...b, held: b.status === "PENDING" || b.status === "PAYMENT_INITIATED" })),
    // A closure only matters if it touches a playing day (a Sunday-only block doesn't).
    blocks: blockRows.filter((b) => rangeHasRentalDay(b.startDate > startDate ? b.startDate : startDate, b.endDate < endDate ? b.endDate : endDate)) as BlockRange[],
  };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Dates                                                                     */
/* ────────────────────────────────────────────────────────────────────────── */

/** The dates customers can book: today through today + advanceDays − 1. */
export function bookingWindow(settings: Pick<BookingSettings, "timezone" | "advanceDays">, now = new Date()) {
  const today = todayInTz(settings.timezone, now);
  return { today, lastDate: addDays(today, settings.advanceDays - 1) };
}

function nowMinuteFor(date: string, today: string, timezone: string): number | null {
  if (date < today) return Number.POSITIVE_INFINITY;
  if (date === today) return nowMinutesInTz(timezone);
  return null;
}

function assertBookableDate(date: string, settings: BookingSettings) {
  if (!isValidISODate(date)) throw new DomainError("Please choose a valid date.");
  const { today, lastDate } = bookingWindow(settings);
  if (date < today) throw new DomainError("That date has already passed. Please choose today or a later date.", "RULE_VIOLATION", 422);
  if (date > lastDate) throw new DomainError(`Courts can be booked up to ${settings.advanceDays} days ahead.`, "RULE_VIOLATION", 422);
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Availability                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Slot grid for one date: one court, every court of a sport, or all courts, for bookings of
 * `duration` minutes (any whole number of hours). Each court also carries the offers that apply
 * to it on that date (`offers`), so the booking page picks the best one for the hours chosen with
 * the same function the server charges with (`quoteBooking`).
 */
export async function getAvailability(input: { date: string; duration: number; sportSlug?: string; courtId?: string; courtSlug?: string }) {
  const settings = await getBookingSettings();
  if (!isDuration(input.duration)) throw new DomainError("Bookings are for a whole number of one-hour slots.");
  assertBookableDate(input.date, settings);
  const { today } = bookingWindow(settings);
  const rows = await loadCourts(db, input);
  const [day, live] = await Promise.all([loadDay(db, input.date, rows.map((r) => r.court.id)), liveOffersOn(db, input.date)]);
  const grid = computeAvailability({
    date: input.date,
    duration: input.duration,
    hours: hoursOf(settings),
    courts: rows.map(engineCourt),
    bookings: day.bookings,
    blocks: day.blocks,
    nowMinute: nowMinuteFor(input.date, today, settings.timezone),
  });
  const byId = new Map(rows.map((r) => [r.court.id, r.court]));
  return {
    ...grid,
    courts: grid.courts.map((c) => {
      const court = byId.get(c.courtId)!;
      const offers: OfferSummary[] = applicableOffers(live, { date: input.date, sportId: court.sportId, courtId: court.id }).map((o) => ({
        id: o.id,
        name: o.name,
        discountType: o.discountType,
        discountBps: o.discountBps,
        amountOff: o.amountOff,
      }));
      return { ...c, offers };
    }),
  };
}

export type HourlyAvailability = Awaited<ReturnType<typeof getAvailability>>;

/**
 * The price breakdown of an hourly booking: the court's price for the slots, the offer valid on
 * the booking date that saves the most (discounting only the hours after the first) and the
 * final amount. Everything comes from the database; nothing the browser sends is used.
 */
export async function quoteHourly(conn: DbOrTx, court: Court, date: string, duration: Duration): Promise<PriceQuote> {
  const subtotal = priceForDuration(court, duration);
  const candidates = applicableOffers(await liveOffersOn(conn, date), { date, sportId: court.sportId, courtId: court.id });
  // Offers need 2+ slots booked together; a 1-hour booking pays the full price.
  return quoteBooking({ subtotal, firstHourPrice: priceForDuration(court, 60), slots: duration / 60 }, candidates);
}

/**
 * Monthly rental availability: for the upcoming rental month (and a plan of 1, 3, 6 or 12 months),
 * which 1-hour daily slots are free on every Monday–Saturday of the period, per court.
 * Before booking opens (3 days before the month) no slots are offered.
 */
export async function getMonthlyAvailability(input: { months: number; sportSlug?: string; courtId?: string; courtSlug?: string }) {
  if (!isMonthlyPlan(input.months)) throw new DomainError(PLAN_ERROR);
  const settings = await getBookingSettings();
  const { today } = bookingWindow(settings);
  const window = upcomingMonthlyWindow(today);
  const { startDate, endDate } = rentalPeriod(window.startDate, input.months);
  const rows = await loadCourts(db, input);
  const period = window.isOpen ? await loadPeriod(db, startDate, endDate, rows.map((r) => r.court.id)) : { bookings: [], blocks: [] };
  const grid = computeAvailability({
    date: startDate,
    duration: MONTHLY_SLOT_MINUTES,
    hours: hoursOf(settings),
    courts: rows.map(engineCourt),
    bookings: period.bookings,
    blocks: period.blocks,
    nowMinute: null,
  });
  const byId = new Map(rows.map((r) => [r.court.id, r.court]));
  return {
    months: input.months,
    period: { startDate, endDate, opensOn: window.opensOn, isOpen: window.isOpen, playingDays: rentalDays(startDate, endDate).length },
    plans: MONTHLY_PLANS.map((p) => ({ months: p.months, label: p.label })),
    hours: grid.hours,
    courts: grid.courts.map((c) => {
      const court = byId.get(c.courtId)!;
      const price = monthlyPlanPrice(court, input.months);
      const slots = window.isOpen && price !== null ? c.slots.map((s) => ({ ...s, price })) : [];
      return {
        ...c,
        price,
        planPrices: Object.fromEntries(MONTHLY_PLANS.map((p) => [p.months, monthlyPlanPrice(court, p.months)])) as Record<number, number | null>,
        slots,
        availableCount: slots.filter((s) => s.state === "AVAILABLE").length,
      };
    }),
  };
}

export type MonthlyAvailability = Awaited<ReturnType<typeof getMonthlyAvailability>>;

export type CourtSnapshot = {
  courtId: string;
  /** Free one-hour slots left today. */
  freeToday: number;
  /** One-hour slots today that haven't started yet. */
  remainingToday: number;
  /** The next free one-hour slot, today or tomorrow. */
  next: { date: string; startMinute: number } | null;
};

/** Live availability summary for the court cards: today's free hours and the next free slot. */
export async function getCourtSnapshots(): Promise<Map<string, CourtSnapshot>> {
  const settings = await getBookingSettings();
  const { today } = bookingWindow(settings);
  const tomorrow = addDays(today, 1);
  const rows = await loadCourts(db);
  const ids = rows.map((r) => r.court.id);
  const [dayToday, dayTomorrow] = await Promise.all([loadDay(db, today, ids), loadDay(db, tomorrow, ids)]);
  const base = { duration: 60 as Duration, hours: hoursOf(settings), courts: rows.map(engineCourt) };
  const a = computeAvailability({ ...base, date: today, ...dayToday, nowMinute: nowMinuteFor(today, today, settings.timezone) });
  const b = settings.advanceDays > 1 ? computeAvailability({ ...base, date: tomorrow, ...dayTomorrow, nowMinute: null }) : null;

  const out = new Map<string, CourtSnapshot>();
  for (const court of a.courts) {
    const firstToday = court.slots.find((s) => s.state === "AVAILABLE");
    const firstTomorrow = b?.courts.find((c) => c.courtId === court.courtId)?.slots.find((s) => s.state === "AVAILABLE");
    out.set(court.courtId, {
      courtId: court.courtId,
      freeToday: court.availableCount,
      remainingToday: court.slots.filter((s) => s.state !== "PAST").length,
      next: firstToday ? { date: today, startMinute: firstToday.startMinute } : firstTomorrow ? { date: tomorrow, startMinute: firstTomorrow.startMinute } : null,
    });
  }
  return out;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Court checks                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

const PLAN_ERROR = "Rental plans are for 1, 3, 6 or 12 months.";

/**
 * Only ACTIVE courts of an active sport take bookings: inactive courts are hidden, courts in
 * maintenance are closed and "coming soon" courts (e.g. Pickleball Court 2) aren't open yet.
 * When the request names a sport, the court must belong to it.
 */
function assertCourtBookable({ court, sport }: CourtRow, sportSlug?: string | null) {
  if (court.status === "INACTIVE" || !sport.isActive) throw new DomainError("That court isn't available for booking.", "NOT_FOUND", 404);
  if (sportSlug && sportSlug !== sport.slug) throw new DomainError(`${court.name} isn't a ${sportSlug.replace(/-/g, " ")} court. Please choose a court for that sport.`, "RULE_VIOLATION", 422);
  if (court.status === "COMING_SOON") throw new DomainError(`${court.name} is coming soon and can't be booked yet. Please choose another court.`, "SLOT_UNAVAILABLE", 409);
  if (court.status === "MAINTENANCE") throw new DomainError(`${court.name} is closed for maintenance.`, "SLOT_UNAVAILABLE", 409);
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Lifecycle helpers                                                         */
/* ────────────────────────────────────────────────────────────────────────── */

export async function transitionBooking(
  tx: DbOrTx,
  bookingId: string,
  status: BookingStatus,
  opts: { note?: string; actorId?: string | null; patch?: Partial<typeof bookings.$inferInsert> } = {},
): Promise<Booking> {
  const [updated] = await tx.update(bookings).set({ status, ...opts.patch }).where(eq(bookings.id, bookingId)).returning();
  await tx.insert(bookingEvents).values({ bookingId, status, note: opts.note?.slice(0, 300) ?? null, actorId: opts.actorId ?? null });
  // Activity log. Cancellations are logged by their callers, which know the reason and whether a refund was issued.
  if (status !== "CANCELLED") {
    const action = status === "CONFIRMED" ? "booking.confirmed" : status === "EXPIRED" ? "booking.expired" : "booking.status_changed";
    await audit(opts.actorId, action, "booking", bookingId, { code: updated!.code, to: status, note: opts.note }, tx);
  }
  return updated!;
}

/** Marks unpaid holds whose timer ran out as EXPIRED, so they stop blocking their slot. */
export async function expireStaleHolds(conn: DbOrTx, scope: { courtId?: string; date?: string } = {}) {
  const expired = await conn
    .update(bookings)
    .set({ status: "EXPIRED" })
    .where(
      and(
        inArray(bookings.status, ["PENDING", "PAYMENT_INITIATED"]),
        lt(bookings.holdExpiresAt, new Date()),
        scope.courtId ? eq(bookings.courtId, scope.courtId) : undefined,
        scope.date ? occupiesDate(scope.date) : undefined,
      ),
    )
    .returning({ id: bookings.id, code: bookings.code });
  if (expired.length) {
    await conn.insert(bookingEvents).values(expired.map((b) => ({ bookingId: b.id, status: "EXPIRED" as const, note: "Payment window elapsed; slot released" })));
    for (const b of expired) await audit(null, "booking.expired", "booking", b.id, { code: b.code, to: "EXPIRED", note: "Payment window elapsed; slot released" }, conn);
  }
  return expired.length;
}

/** Locks the court row for the rest of the transaction; concurrent bookings of it queue here. */
export async function lockCourt(tx: Transaction, courtId: string): Promise<CourtRow> {
  const [court] = await tx.select().from(courts).where(eq(courts.id, courtId)).for("update");
  if (!court) throw new DomainError("Court not found.", "NOT_FOUND", 404);
  const [sport] = await tx.select({ id: sports.id, slug: sports.slug, name: sports.name, isActive: sports.isActive }).from(sports).where(eq(sports.id, court.sportId));
  return { court, sport: sport! };
}

function describeConflict(kind: "maintenance" | "blocked" | "booking") {
  if (kind === "maintenance") return "This court is closed for maintenance at that time.";
  if (kind === "blocked") return "This slot has been closed by the facility. Please choose another time.";
  return "Sorry, that slot was just booked by someone else. Please pick another time.";
}

/** Why [start, end) is not free on a court, given the day's occupancy, or null. */
function conflictIn(day: Awaited<ReturnType<typeof loadDay>>, courtId: string, start: number, end: number) {
  const block = day.blocks.find(
    (b) => b.courtId === courtId && (b.startMinute === null || b.endMinute === null || rangesOverlap(start, end, b.startMinute, b.endMinute)),
  );
  if (block) return block.type === "MAINTENANCE" ? ("maintenance" as const) : ("blocked" as const);
  if (day.bookings.some((b) => b.courtId === courtId && rangesOverlap(start, end, b.startMinute, b.endMinute))) return "booking" as const;
  return null;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Create a booking hold                                                     */
/* ────────────────────────────────────────────────────────────────────────── */

export type CreateHoldInput = {
  courtId: string;
  /** The sport the customer chose; checked against the court when given. */
  sportSlug?: string | null;
  date: string;
  startMinute: number;
  duration: number;
  customer: { name: string; phone: string; email: string };
  notes?: string | null;
};

/**
 * Validates a requested slot against every rule and reserves it as an unpaid PENDING hold.
 * Price, end time and hold expiry are computed here; nothing from the browser is trusted
 * beyond the court, date, start time and duration. The court row lock serialises concurrent
 * requests for the same court, and the database's EXCLUDE constraint and rules trigger reject
 * anything that slips past.
 */
export async function createBookingHold(input: CreateHoldInput): Promise<Booking & { courtName: string; sportName: string }> {
  const settings = await getBookingSettings();
  assertBookableDate(input.date, settings);
  const endMinute = input.startMinute + input.duration;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        const row = await lockCourt(tx, input.courtId);
        const { court, sport } = row;
        assertCourtBookable(row, input.sportSlug);

        const violation = checkSlotRules(input.startMinute, input.duration, hoursOf(settings));
        if (violation) throw new DomainError(violation.message, "RULE_VIOLATION", 422);
        const { today } = bookingWindow(settings);
        if (input.date === today && input.startMinute <= nowMinutesInTz(settings.timezone)) {
          throw new DomainError("That slot has already started. Please choose a later time.", "RULE_VIOLATION", 422);
        }

        await expireStaleHolds(tx, { courtId: court.id, date: input.date });
        const day = await loadDay(tx, input.date, [court.id]);
        const conflict = conflictIn(day, court.id, input.startMinute, endMinute);
        if (conflict) throw new DomainError(describeConflict(conflict), "SLOT_UNAVAILABLE", 409);

        // The amount charged: the court's price for this many slots, less the best offer valid on
        // the booking date (never the browser's numbers). Validated by checkSlotRules above.
        const quote = await quoteHourly(tx, court, input.date, input.duration);
        const [booking] = await tx
          .insert(bookings)
          .values({
            code: randomCode("SP"),
            sportId: court.sportId,
            courtId: court.id,
            customerName: input.customer.name,
            customerPhone: input.customer.phone,
            customerEmail: input.customer.email,
            date: input.date,
            endDate: input.date,
            startMinute: input.startMinute,
            endMinute,
            subtotal: quote.subtotal,
            discount: quote.discount,
            total: quote.total,
            offerId: quote.offer?.id ?? null,
            offerName: quote.offer?.name ?? null,
            offerDiscountType: quote.offer?.discountType ?? null,
            offerDiscountBps: quote.offer?.discountBps ?? null,
            offerAmountOff: quote.offer?.amountOff ?? null,
            status: "PENDING",
            source: "ONLINE",
            notes: input.notes || null,
            holdExpiresAt: new Date(Date.now() + settings.holdMinutes * 60_000),
          })
          .returning();
        const slots = slotsOf(input.duration);
        await tx.insert(bookingEvents).values({
          bookingId: booking!.id,
          status: "PENDING",
          note: `Slot held: ${court.name} · ${formatDate(input.date)} · ${formatTimeRange(input.startMinute, endMinute)} (${slotLabel(slots)})${quote.offer ? ` · ${quote.offer.name} −${formatMoney(quote.discount)}` : ""}`,
        });
        await audit(
          null,
          "booking.created",
          "booking",
          booking!.id,
          {
            code: booking!.code,
            court: court.name,
            date: input.date,
            time: formatTimeRange(input.startMinute, endMinute),
            slots,
            subtotal: quote.subtotal,
            discount: quote.discount,
            offer: quote.offer?.name ?? null,
            total: quote.total,
            customer: input.customer.name,
          },
          tx,
        );
        return { ...booking!, courtName: court.name, sportName: sport.name };
      });
    } catch (err) {
      if (isExclusionViolation(err)) throw new DomainError(describeConflict("booking"), "SLOT_UNAVAILABLE", 409);
      const rule = bookingRuleViolation(err);
      if (rule) throw new DomainError(rule, "RULE_VIOLATION", 422);
      // Extremely unlikely booking-code collision: retry with a fresh code.
      if (isUniqueViolation(err) && attempt < 2) continue;
      throw err;
    }
  }
  throw new DomainError("We couldn't reserve that slot. Please try again.");
}

export type CreateMonthlyHoldInput = {
  courtId: string;
  /** The sport the customer chose; checked against the court when given. */
  sportSlug?: string | null;
  /** The 1st of the rental's first month (YYYY-MM-DD). */
  startDate: string;
  months: number;
  startMinute: number;
  customer: { name: string; phone: string; email: string };
  notes?: string | null;
};

/**
 * Reserves a monthly or long-term rental — the same 1-hour slot every Monday–Saturday of 1, 3,
 * 6 or 12 calendar months — as an unpaid PENDING hold, paid through the same Razorpay checkout as hourly
 * bookings. The opening rule (3 days before the month), the price (the court's rate card) and
 * the period are decided here; the browser only chooses the court, plan and start time. The
 * court row lock serialises concurrent requests and the EXCLUDE constraint backs up the
 * conflict check against every hourly and monthly booking on those days.
 */
export async function createMonthlyHold(input: CreateMonthlyHoldInput): Promise<Booking & { courtName: string; sportName: string }> {
  if (!isMonthlyPlan(input.months)) throw new DomainError(PLAN_ERROR);
  const settings = await getBookingSettings();
  const { today } = bookingWindow(settings);
  const startError = monthlyStartError(input.startDate, today);
  if (startError) throw new DomainError(startError, "RULE_VIOLATION", 422);
  const { startDate, endDate } = rentalPeriod(input.startDate, input.months);
  const endMinute = input.startMinute + MONTHLY_SLOT_MINUTES;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        const row = await lockCourt(tx, input.courtId);
        const { court, sport } = row;
        assertCourtBookable(row, input.sportSlug);
        const violation = checkSlotRules(input.startMinute, MONTHLY_SLOT_MINUTES, hoursOf(settings));
        if (violation) throw new DomainError(violation.message, "RULE_VIOLATION", 422);

        // The amount charged: the court's rate-card plan price (never the browser's).
        const price = monthlyPlanPrice(court, input.months);
        if (price === null || price < 100) throw new DomainError(`${court.name} doesn't offer a ${input.months}-month plan.`, "RULE_VIOLATION", 422);

        await expireStaleHolds(tx, { courtId: court.id });
        const period = await loadPeriod(tx, startDate, endDate, [court.id]);
        const block = period.blocks.find((b) => b.startMinute === null || b.endMinute === null || rangesOverlap(input.startMinute, endMinute, b.startMinute, b.endMinute));
        if (block) {
          throw new DomainError(`${court.name} is closed for part of this period at that time${block.reason ? ` (${block.reason})` : ""}. Please choose another time.`, "SLOT_UNAVAILABLE", 409);
        }
        const clash = period.bookings.find((b) => rangesOverlap(input.startMinute, endMinute, b.startMinute, b.endMinute));
        if (clash) {
          const on = clash.kind === "MONTHLY" ? "by another monthly rental" : `on ${formatDate(clash.date, "long")}`;
          throw new DomainError(`That time is already booked ${on}, so it can't be reserved for the whole period. Please choose another time.`, "SLOT_UNAVAILABLE", 409);
        }

        const [booking] = await tx
          .insert(bookings)
          .values({
            code: randomCode("SP"),
            kind: "MONTHLY",
            planMonths: input.months,
            sportId: court.sportId,
            courtId: court.id,
            customerName: input.customer.name,
            customerPhone: input.customer.phone,
            customerEmail: input.customer.email,
            date: startDate,
            endDate,
            startMinute: input.startMinute,
            endMinute,
            subtotal: price,
            discount: 0,
            total: price,
            status: "PENDING",
            source: "ONLINE",
            notes: input.notes || null,
            holdExpiresAt: new Date(Date.now() + settings.holdMinutes * 60_000),
          })
          .returning();
        const what = `${court.name} · ${formatPeriod(startDate, endDate)} · ${formatTimeRange(input.startMinute, endMinute)} Mon–Sat`;
        await tx.insert(bookingEvents).values({ bookingId: booking!.id, status: "PENDING", note: `Monthly slot held: ${what}` });
        await audit(
          null,
          "booking.created",
          "booking",
          booking!.id,
          { code: booking!.code, kind: "MONTHLY", court: court.name, period: formatPeriod(startDate, endDate), time: formatTimeRange(input.startMinute, endMinute), total: price, customer: input.customer.name },
          tx,
        );
        return { ...booking!, courtName: court.name, sportName: sport.name };
      });
    } catch (err) {
      if (isExclusionViolation(err)) throw new DomainError("Sorry, that time was just booked by someone else for part of this period. Please pick another time.", "SLOT_UNAVAILABLE", 409);
      const rule = bookingRuleViolation(err);
      if (rule) throw new DomainError(rule, "RULE_VIOLATION", 422);
      if (isUniqueViolation(err) && attempt < 2) continue;
      throw err;
    }
  }
  throw new DomainError("We couldn't reserve that slot. Please try again.");
}

/**
 * The customer gave up on paying (closed checkout and chose another slot): free the slot now
 * instead of waiting for the hold to run out. A payment that still completes later is handled
 * by the payment service (re-activated if the slot is still free, refunded otherwise).
 */
export async function releaseHold(code: string) {
  await db.transaction(async (tx) => {
    const [booking] = await tx.select().from(bookings).where(eq(bookings.code, code)).for("update");
    if (!booking) throw new DomainError("Booking not found.", "NOT_FOUND", 404);
    if (booking.status !== "PENDING" && booking.status !== "PAYMENT_INITIATED") return;
    await transitionBooking(tx, booking.id, "EXPIRED", { note: "Checkout abandoned; slot released", patch: { holdExpiresAt: null } });
  });
}
