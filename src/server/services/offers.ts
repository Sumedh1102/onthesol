import "server-only";
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/server/db";
import { bookings, courts, offers, sports, type Offer } from "@/server/db/schema";
import { offerStatus, offerValueLabel, validTerms, type DiscountType, type OfferRule, type OfferScopeValue, type OfferStatus } from "@/lib/offers";
import { isValidISODate, todayInTz } from "@/lib/time";
import { audit } from "@/server/audit";
import { DomainError } from "@/server/errors";
import { getBookingSettings } from "@/server/settings";

/**
 * Promotional offers: storage and admin management. Which offer a booking gets, and how much it
 * saves, is decided by the pure rules in src/lib/offers.ts; the booking service calls
 * `liveOffersOn` inside its transaction and charges what those rules say.
 */

export function toRule(o: Offer): OfferRule {
  return {
    id: o.id,
    name: o.name,
    discountType: o.discountType,
    discountBps: o.discountBps,
    amountOff: o.amountOff,
    validFrom: o.validFrom,
    validUntil: o.validUntil,
    scope: o.scope,
    sportId: o.sportId,
    courtId: o.courtId,
    isActive: o.isActive,
    archivedAt: o.archivedAt,
  };
}

/** Active, non-archived offers valid on `date` (any scope). The caller picks the best one per court. */
export async function liveOffersOn(conn: DbOrTx, date: string): Promise<OfferRule[]> {
  const rows = await conn
    .select()
    .from(offers)
    .where(and(eq(offers.isActive, true), isNull(offers.archivedAt), lte(offers.validFrom, date), gte(offers.validUntil, date)));
  return rows.map(toRule);
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Admin                                                                     */
/* ────────────────────────────────────────────────────────────────────────── */

export type OfferInput = {
  name: string;
  discountType: DiscountType;
  /** PERCENT: basis points (2000 = 20%). Ignored for FIXED. */
  discountBps: number | null;
  /** FIXED: paise off once per booking (10000 = ₹100). Ignored for PERCENT. */
  amountOff: number | null;
  validFrom: string;
  validUntil: string;
  scope: OfferScopeValue;
  sportId: string | null;
  courtId: string | null;
  isActive: boolean;
};

export type OfferListItem = Offer & {
  status: OfferStatus;
  sportName: string | null;
  courtName: string | null;
  /** Bookings (any status) that used the offer. */
  bookingCount: number;
};

async function today() {
  const settings = await getBookingSettings();
  return todayInTz(settings.timezone);
}

/** Every offer for the admin table: live and upcoming first, then the rest, newest first. */
export async function listOffers(): Promise<{ today: string; offers: OfferListItem[] }> {
  const day = await today();
  const rows = await db
    .select({ offer: offers, sportName: sports.name, courtName: courts.name })
    .from(offers)
    .leftJoin(sports, eq(sports.id, offers.sportId))
    .leftJoin(courts, eq(courts.id, offers.courtId))
    .orderBy(desc(offers.createdAt));
  const ids = rows.map((r) => r.offer.id);
  const usage = ids.length
    ? await db.select({ offerId: bookings.offerId, n: count() }).from(bookings).where(inArray(bookings.offerId, ids)).groupBy(bookings.offerId)
    : [];
  const used = new Map(usage.map((u) => [u.offerId, Number(u.n)]));
  const order: Record<OfferStatus, number> = { ACTIVE: 0, SCHEDULED: 1, INACTIVE: 2, EXPIRED: 3, ARCHIVED: 4 };
  const list = rows.map((r) => ({
    ...r.offer,
    status: offerStatus(r.offer, day),
    sportName: r.sportName,
    courtName: r.courtName,
    bookingCount: used.get(r.offer.id) ?? 0,
  }));
  list.sort((a, b) => order[a.status] - order[b.status] || (a.status === "SCHEDULED" ? a.validFrom.localeCompare(b.validFrom) : 0));
  return { today: day, offers: list };
}

export async function getOffer(id: string): Promise<Offer | null> {
  const [row] = await db.select().from(offers).where(eq(offers.id, id)).limit(1);
  return row ?? null;
}

/** Sports and courts an offer can target (the live catalogue, inactive ones left out). */
export async function offerTargets() {
  const [sportRows, courtRows] = await Promise.all([
    db.select({ id: sports.id, name: sports.name }).from(sports).where(eq(sports.isActive, true)).orderBy(asc(sports.sortOrder)),
    db
      .select({ id: courts.id, name: courts.name, sportId: courts.sportId, status: courts.status })
      .from(courts)
      .innerJoin(sports, eq(sports.id, courts.sportId))
      .where(and(eq(sports.isActive, true), sql`${courts.status} <> 'INACTIVE'`))
      .orderBy(asc(sports.sortOrder), asc(courts.sortOrder)),
  ]);
  return { sports: sportRows, courts: courtRows };
}

/** Server-side checks of an offer (the form checks the same things for instant feedback). */
async function validated(input: OfferInput): Promise<OfferInput> {
  const name = input.name.replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 80) throw new DomainError("Give the offer a name of 2–80 characters.");
  const fixed = input.discountType === "FIXED";
  if (input.discountType !== "PERCENT" && !fixed) throw new DomainError("Choose a percentage or a fixed amount discount.");
  const terms = { discountType: input.discountType, discountBps: fixed ? null : input.discountBps, amountOff: fixed ? input.amountOff : null };
  if (!validTerms(terms)) {
    throw new DomainError(fixed ? "The fixed discount must be from ₹1 to ₹50,000." : "The discount must be more than 0% and at most 90%.");
  }
  if (!isValidISODate(input.validFrom) || !isValidISODate(input.validUntil)) throw new DomainError("Choose valid start and end dates.");
  if (input.validUntil < input.validFrom) throw new DomainError("The end date can't be earlier than the start date.");
  let sportId: string | null = null;
  let courtId: string | null = null;
  if (input.scope === "SPORT") {
    if (!input.sportId) throw new DomainError("Choose the sport this offer applies to.");
    const [s] = await db.select({ id: sports.id }).from(sports).where(eq(sports.id, input.sportId)).limit(1);
    if (!s) throw new DomainError("That sport doesn't exist.");
    sportId = s.id;
  } else if (input.scope === "COURT") {
    if (!input.courtId) throw new DomainError("Choose the court this offer applies to.");
    const [c] = await db.select({ id: courts.id }).from(courts).where(eq(courts.id, input.courtId)).limit(1);
    if (!c) throw new DomainError("That court doesn't exist.");
    courtId = c.id;
  }
  return { ...input, ...terms, name, sportId, courtId };
}

function describe(o: Pick<Offer, "name" | "discountType" | "discountBps" | "amountOff" | "validFrom" | "validUntil" | "scope" | "isActive">) {
  return { name: o.name, discount: offerValueLabel(o), validFrom: o.validFrom, validUntil: o.validUntil, scope: o.scope, active: o.isActive };
}

export async function createOffer(input: OfferInput, actorId: string) {
  const v = await validated(input);
  const [row] = await db.insert(offers).values({ ...v, createdById: actorId }).returning();
  await audit(actorId, "offer.created", "offer", row!.id, describe(row!));
  return row!;
}

/**
 * Edits an offer. Bookings that already used it keep the discount they were given (each booking
 * stores its own amounts and a snapshot of the offer); the change applies to new bookings.
 */
export async function updateOffer(id: string, input: OfferInput, actorId: string) {
  const v = await validated(input);
  const before = await getOffer(id);
  if (!before) throw new DomainError("That offer no longer exists.", "NOT_FOUND", 404);
  if (before.archivedAt) throw new DomainError("Restore the offer before editing it.");
  const [row] = await db.update(offers).set(v).where(eq(offers.id, id)).returning();
  await audit(actorId, "offer.updated", "offer", id, { before: describe(before), after: describe(row!) });
  return row!;
}

export async function setOfferActive(id: string, active: boolean, actorId: string) {
  const [row] = await db.update(offers).set({ isActive: active }).where(and(eq(offers.id, id), isNull(offers.archivedAt))).returning();
  if (!row) throw new DomainError("That offer doesn't exist or is archived.", "NOT_FOUND", 404);
  await audit(actorId, active ? "offer.activated" : "offer.deactivated", "offer", id, describe(row));
  return row;
}

/** Archives (hides and switches off) an offer, or restores an archived one as inactive. */
export async function setOfferArchived(id: string, archived: boolean, actorId: string) {
  const [row] = await db
    .update(offers)
    .set(archived ? { archivedAt: new Date(), isActive: false } : { archivedAt: null, isActive: false })
    .where(eq(offers.id, id))
    .returning();
  if (!row) throw new DomainError("That offer no longer exists.", "NOT_FOUND", 404);
  await audit(actorId, archived ? "offer.archived" : "offer.restored", "offer", id, describe(row));
  return row;
}

/** Deletes an offer that no booking has used; offers with bookings can only be archived. */
export async function deleteOffer(id: string, actorId: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(offers).where(eq(offers.id, id)).for("update");
    if (!row) throw new DomainError("That offer no longer exists.", "NOT_FOUND", 404);
    const [used] = await tx.select({ n: count() }).from(bookings).where(eq(bookings.offerId, id));
    if (Number(used?.n ?? 0) > 0) throw new DomainError("Bookings have used this offer, so it can't be deleted. Archive it instead.", "CONFLICT", 409);
    await tx.delete(offers).where(eq(offers.id, id));
    await audit(actorId, "offer.deleted", "offer", id, describe(row), tx);
    return row;
  });
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Website                                                                   */
/* ────────────────────────────────────────────────────────────────────────── */

export type PublicOffer = {
  id: string;
  name: string;
  discountType: DiscountType;
  discountBps: number | null;
  amountOff: number | null;
  validUntil: string;
  /** "All sports" / "Badminton" / "Badminton Court 1". */
  appliesTo: string;
};

/**
 * Offers to advertise on the website (the announcement bar): active, not archived and valid
 * today (Asia/Kolkata) — so expired, deactivated, archived and not-yet-started offers drop out
 * on their own. Biggest percentage first, then fixed amounts by size. Never throws: on a
 * database error the bar simply doesn't show.
 */
export async function publicOffers(): Promise<PublicOffer[]> {
  try {
    const day = await today();
    const rows = await db
      .select({ offer: offers, sportName: sports.name, courtName: courts.name })
      .from(offers)
      .leftJoin(sports, eq(sports.id, offers.sportId))
      .leftJoin(courts, eq(courts.id, offers.courtId))
      .where(and(eq(offers.isActive, true), isNull(offers.archivedAt), lte(offers.validFrom, day), gte(offers.validUntil, day)));
    return rows
      .filter((r) => validTerms(r.offer))
      .map(({ offer: o, sportName, courtName }) => ({
        id: o.id,
        name: o.name,
        discountType: o.discountType,
        discountBps: o.discountBps,
        amountOff: o.amountOff,
        validUntil: o.validUntil,
        appliesTo: o.scope === "SPORT" ? (sportName ?? "One sport") : o.scope === "COURT" ? (courtName ?? "One court") : "All sports",
      }))
      .sort((a, b) => (a.discountType === b.discountType ? (b.discountBps ?? b.amountOff ?? 0) - (a.discountBps ?? a.amountOff ?? 0) : a.discountType === "PERCENT" ? -1 : 1) || a.name.localeCompare(b.name));
  } catch (err) {
    console.error("[offers] couldn't load offers for the website", err);
    return [];
  }
}
