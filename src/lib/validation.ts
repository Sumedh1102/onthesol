import { z } from "zod";
import { PLAN_MONTHS } from "@/lib/booking/monthly";
import { isDuration } from "@/lib/booking/rules";

/** Shared input schemas (server actions and API routes; safe to import on the client). */

/** Trims, collapses whitespace and strips control characters. */
const cleanText = (max: number) =>
  z
    .string()
    .transform((v) => v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim())
    .pipe(z.string().max(max));

export const nameSchema = cleanText(120).pipe(z.string().min(2, "Enter your full name"));
/** Staff password rule (the same one used for changing your own password). */
export const MIN_PASSWORD_LENGTH = 12;
export const newPasswordSchema = z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`).max(200, "That's too long");
export const emailSchema = z.string().trim().toLowerCase().max(180).pipe(z.email("Enter a valid email address"));

/** Mobile number: 10 digits, optionally with +91 / 0 prefix and spaces or dashes. Stored as +91XXXXXXXXXX. */
export const phoneSchema = z
  .string()
  .trim()
  .max(20)
  .transform((v) => v.replace(/[\s()-]/g, ""))
  .refine((v) => /^(\+91|91|0)?[6-9]\d{9}$/.test(v), "Enter a valid 10-digit Indian mobile number")
  .transform((v) => `+91${v.slice(-10)}`);

export const optionalText = (max = 500) =>
  cleanText(max)
    .optional()
    .transform((v) => v || null);
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date");
export const uuid = z.uuid();
/** Booking length in minutes: a whole number of one-hour slots (60, 120, 180, …). The booking hours cap it further on the server. */
export const durationSchema = z.coerce.number().refine(isDuration, { error: "Bookings are for a whole number of one-hour slots" });

/** Sport slugs come from the database (lowercase words and hyphens), not a fixed list. */
export const sportSlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Unknown sport").max(60);

/** What the booking form sends. Price, end time and status are always computed by the server. */
export const bookingRequestSchema = z.object({
  courtId: uuid,
  /** Optional: the sport the customer chose; the server checks the court belongs to it. */
  sport: sportSlugSchema.optional(),
  date: isoDate,
  startMinute: z.number().int().min(0).max(1439),
  duration: durationSchema,
  name: nameSchema,
  email: emailSchema,
  phone: phoneSchema,
  notes: optionalText(300),
});

/** A rental plan length: 1, 3, 6 or 12 months (lib/booking/monthly.ts). */
export const planMonthsSchema = z.coerce
  .number()
  .refine((m) => (PLAN_MONTHS as readonly number[]).includes(m), { error: "Rental plans are for 1, 3, 6 or 12 months" });

/** A monthly / long-term rental request: court, plan and daily start time; period and price come from the server. */
export const monthlyBookingRequestSchema = z.object({
  type: z.literal("monthly"),
  courtId: uuid,
  sport: sportSlugSchema.optional(),
  /** The rental's first month, YYYY-MM-01. */
  startDate: isoDate,
  months: planMonthsSchema,
  startMinute: z.number().int().min(0).max(1439),
  name: nameSchema,
  email: emailSchema,
  phone: phoneSchema,
  notes: optionalText(300),
});


export const monthlyAvailabilityQuerySchema = z.object({
  months: planMonthsSchema.default(1),
  court: z.string().max(80).optional(),
  sport: sportSlugSchema.optional(),
});

export const availabilityQuerySchema = z.object({
  date: isoDate,
  duration: durationSchema.default(60),
  court: z.string().max(80).optional(),
  sport: sportSlugSchema.optional(),
});

export const bookingCodeSchema = z.string().regex(/^SP-[2-9A-HJ-NP-Z]{6}$/, "Invalid booking reference");

export type FieldErrors = Record<string, string[] | undefined>;

export function fieldErrorsOf(error: z.ZodError): FieldErrors {
  return z.flattenError(error).fieldErrors as FieldErrors;
}
