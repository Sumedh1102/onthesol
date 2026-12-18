-- Operating hours 6:00 AM – 12:00 AM, long-term (6 and 12-month) rentals and "coming soon" courts.
--
-- 1. court_status gains COMING_SOON: a court listed on the website with a badge that can't be
--    booked yet. The type is recreated (rather than ALTER TYPE … ADD VALUE) because migrations run
--    in one transaction and PostgreSQL won't let a value added that way be used before commit.
--    Only courts.status uses the type. Pickleball Court 2 becomes COMING_SOON; its row and any
--    existing bookings are kept (fresh databases get the status from scripts/lib/catalogue.ts).
-- 2. Booking hours: the default window becomes 6:00 AM – 12:00 AM (openMinute 360, closeMinute
--    1440 — midnight is the end of the booking day, so the last 2-hour booking is 10 PM – 12 AM
--    and the last 1-hour booking 11 PM – 12 AM). The stored `booking` settings row is moved to
--    the new hours, and the rules trigger falls back to them, exactly like normalizeBookingHours
--    in src/lib/booking/rules.ts.
-- 3. Monthly rentals: plan_months must be one of the published plans (1, 3, 6 or 12), as in
--    MONTHLY_PLANS (src/lib/booking/monthly.ts). Existing rows already satisfy this.
ALTER TYPE "public"."court_status" RENAME TO "court_status_old";
--> statement-breakpoint
CREATE TYPE "public"."court_status" AS ENUM('ACTIVE', 'MAINTENANCE', 'INACTIVE', 'COMING_SOON');
--> statement-breakpoint
ALTER TABLE "courts" ALTER COLUMN "status" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "courts" ALTER COLUMN "status" SET DATA TYPE "public"."court_status" USING "status"::text::"public"."court_status";
--> statement-breakpoint
ALTER TABLE "courts" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
--> statement-breakpoint
DROP TYPE "public"."court_status_old";
--> statement-breakpoint
UPDATE "courts" SET "status" = 'COMING_SOON' WHERE "slug" = 'pickleball-court-2' AND "status" = 'ACTIVE';
--> statement-breakpoint
-- Only the old default window (7 AM – 10 PM, or unset) moves to the new default; hours an
-- administrator set to anything else are kept.
UPDATE "settings"
   SET "value" = "value" || '{"openMinute": 360, "closeMinute": 1440}'::jsonb
 WHERE "key" = 'booking' AND jsonb_typeof("value") = 'object'
   AND coalesce("value" -> 'openMinute', '420'::jsonb) = '420'::jsonb
   AND coalesce("value" -> 'closeMinute', '1320'::jsonb) = '1320'::jsonb;
--> statement-breakpoint
-- Booking rules enforced by the database (the booking service checks the same rules first,
-- with friendly messages; see src/lib/booking/rules.ts and src/lib/booking/monthly.ts):
--   * a booking lies within the booking hours (settings.booking openMinute–closeMinute,
--     default 06:00–24:00; invalid settings fall back to the default),
--   * it starts on the hour; hourly bookings last 60 or 120 minutes, monthly rentals 60,
--   * a monthly rental is a 1, 3, 6 or 12-month plan covering whole calendar months: it starts
--     on the 1st and ends on the last day of its final month,
--   * the booking's sport matches its court's sport.
-- Only active bookings are checked, and only when they are created or moved, so status
-- changes on historical rows keep working. (When monthly booking opens — 3 days before the
-- month — and whether a court is bookable (ACTIVE) are checked by the booking service.)
CREATE OR REPLACE FUNCTION "enforce_booking_rules"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  court_sport uuid;
  cfg jsonb;
  open_json jsonb;
  close_json jsonb;
  open_m numeric;
  close_m numeric;
  open_minute integer := 360;
  close_minute integer := 1440;
BEGIN
  IF NEW."status" NOT IN ('PENDING', 'PAYMENT_INITIATED', 'PAID', 'CONFIRMED') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW."court_id" = OLD."court_id" AND NEW."date" = OLD."date" AND NEW."end_date" = OLD."end_date"
     AND NEW."kind" = OLD."kind" AND NEW."plan_months" IS NOT DISTINCT FROM OLD."plan_months"
     AND NEW."start_minute" = OLD."start_minute" AND NEW."end_minute" = OLD."end_minute" THEN
    RETURN NEW;
  END IF;

  SELECT "value" INTO cfg FROM "settings" WHERE "key" = 'booking';
  open_json := coalesce(cfg -> 'openMinute', to_jsonb(360));
  close_json := coalesce(cfg -> 'closeMinute', to_jsonb(1440));
  IF jsonb_typeof(open_json) = 'number' AND jsonb_typeof(close_json) = 'number' THEN
    open_m := (open_json #>> '{}')::numeric;
    close_m := (close_json #>> '{}')::numeric;
    IF open_m = trunc(open_m) AND close_m = trunc(close_m)
       AND open_m >= 0 AND close_m <= 1440 AND mod(open_m, 60) = 0 AND mod(close_m, 60) = 0
       AND close_m - open_m >= 60 THEN
      open_minute := open_m::integer;
      close_minute := close_m::integer;
    END IF;
  END IF;

  IF NEW."start_minute" < open_minute OR NEW."end_minute" > close_minute THEN
    RAISE EXCEPTION 'That time is outside the booking hours.' USING ERRCODE = 'SP001';
  END IF;
  IF NEW."kind" = 'MONTHLY' THEN
    IF NEW."start_minute" % 60 <> 0 OR NEW."end_minute" - NEW."start_minute" <> 60 THEN
      RAISE EXCEPTION 'Monthly rentals are for a one-hour slot starting on the hour.' USING ERRCODE = 'SP002';
    END IF;
    IF NEW."plan_months" IS NULL OR NEW."plan_months" NOT IN (1, 3, 6, 12)
       OR NEW."date" <> date_trunc('month', NEW."date")::date
       OR NEW."end_date" <> (NEW."date" + make_interval(months => NEW."plan_months") - interval '1 day')::date THEN
      RAISE EXCEPTION 'Monthly rentals are 1, 3, 6 or 12-month plans covering whole calendar months.' USING ERRCODE = 'SP005';
    END IF;
  ELSIF NEW."start_minute" % 60 <> 0 OR (NEW."end_minute" - NEW."start_minute") NOT IN (60, 120) THEN
    RAISE EXCEPTION 'Bookings start on the hour and last one or two hours.' USING ERRCODE = 'SP002';
  END IF;

  SELECT c."sport_id" INTO court_sport FROM "courts" c WHERE c."id" = NEW."court_id";
  IF court_sport IS DISTINCT FROM NEW."sport_id" THEN
    RAISE EXCEPTION 'The booking''s sport does not match its court.' USING ERRCODE = 'SP004';
  END IF;
  RETURN NEW;
END $$;
