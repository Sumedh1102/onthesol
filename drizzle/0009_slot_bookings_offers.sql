-- Flexible hourly slot bookings and promotional offers.
--
-- 1. Hourly bookings may last any whole number of consecutive hours (1, 2, 3, …) within the
--    booking hours, instead of only one or two. The rules trigger below is the one from
--    drizzle/0008_operating_hours_plans.sql with only the hourly duration check changed; keep it
--    in sync with checkSlotRules in src/lib/booking/rules.ts.
-- 2. courts.longer_prices: cumulative package prices for 3, 4, … hours (element 0 = 3 hours).
--    Empty for every existing court; the booking engine then prices longer bookings from the
--    1-hour and 2-hour packages (priceForSlots in src/lib/booking/engine.ts).
-- 3. offers: percentage discounts managed in /admin/offers. bookings gains offer_id and a
--    snapshot of the offer applied (offer_name, offer_discount_bps); subtotal / discount / total
--    already hold the base amount, the discount and the amount charged.
-- 4. bookings.slot_count: generated from the minutes, so existing bookings get it too.
-- Nothing is deleted; existing bookings keep their amounts.
CREATE TYPE "public"."offer_scope" AS ENUM('ALL', 'SPORT', 'COURT');--> statement-breakpoint
CREATE TABLE "offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(80) NOT NULL,
	"discount_bps" integer NOT NULL,
	"valid_from" date NOT NULL,
	"valid_until" date NOT NULL,
	"scope" "offer_scope" DEFAULT 'ALL' NOT NULL,
	"sport_id" uuid,
	"court_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offers_dates" CHECK ("offers"."valid_until" >= "offers"."valid_from"),
	CONSTRAINT "offers_discount_range" CHECK ("offers"."discount_bps" BETWEEN 1 AND 9000),
	CONSTRAINT "offers_scope_target" CHECK (("offers"."scope" = 'ALL' AND "offers"."sport_id" IS NULL AND "offers"."court_id" IS NULL) OR ("offers"."scope" = 'SPORT' AND "offers"."sport_id" IS NOT NULL AND "offers"."court_id" IS NULL) OR ("offers"."scope" = 'COURT' AND "offers"."court_id" IS NOT NULL AND "offers"."sport_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "slot_count" smallint GENERATED ALWAYS AS ((("end_minute" - "start_minute") / 60)) STORED;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "offer_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "offer_name" varchar(80);--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "offer_discount_bps" integer;--> statement-breakpoint
ALTER TABLE "courts" ADD COLUMN "longer_prices" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_sport_id_sports_id_fk" FOREIGN KEY ("sport_id") REFERENCES "public"."sports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_court_id_courts_id_fk" FOREIGN KEY ("court_id") REFERENCES "public"."courts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "offers_validity_idx" ON "offers" USING btree ("valid_from","valid_until");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_offer_idx" ON "bookings" USING btree ("offer_id");--> statement-breakpoint
ALTER TABLE "courts" ADD CONSTRAINT "courts_longer_prices_valid" CHECK (0 <= ALL("courts"."longer_prices") AND cardinality("courts"."longer_prices") <= 22);--> statement-breakpoint
-- Booking rules enforced by the database (the booking service checks the same rules first,
-- with friendly messages; see src/lib/booking/rules.ts and src/lib/booking/monthly.ts):
--   * a booking lies within the booking hours (settings.booking openMinute–closeMinute,
--     default 06:00–24:00; invalid settings fall back to the default),
--   * it starts on the hour; hourly bookings last a whole number of hours (at least one),
--     monthly rentals one hour,
--   * a monthly rental is a 1, 3, 6 or 12-month plan covering whole calendar months,
--   * the booking's sport matches its court's sport.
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
  ELSIF NEW."start_minute" % 60 <> 0 OR (NEW."end_minute" - NEW."start_minute") % 60 <> 0
        OR NEW."end_minute" - NEW."start_minute" < 60 THEN
    RAISE EXCEPTION 'Bookings start on the hour and last a whole number of hours.' USING ERRCODE = 'SP002';
  END IF;

  SELECT c."sport_id" INTO court_sport FROM "courts" c WHERE c."id" = NEW."court_id";
  IF court_sport IS DISTINCT FROM NEW."sport_id" THEN
    RAISE EXCEPTION 'The booking''s sport does not match its court.' USING ERRCODE = 'SP004';
  END IF;
  RETURN NEW;
END $$;
