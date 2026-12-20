CREATE TYPE "public"."offer_discount_type" AS ENUM('PERCENT', 'FIXED');--> statement-breakpoint
ALTER TABLE "offers" DROP CONSTRAINT "offers_discount_range";--> statement-breakpoint
ALTER TABLE "offers" ALTER COLUMN "discount_bps" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "offer_discount_type" "offer_discount_type";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "offer_amount_off" integer;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "discount_type" "offer_discount_type" DEFAULT 'PERCENT' NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "amount_off" integer;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_discount_value" CHECK (("offers"."discount_type" = 'PERCENT' AND "offers"."discount_bps" BETWEEN 1 AND 9000 AND "offers"."amount_off" IS NULL) OR ("offers"."discount_type" = 'FIXED' AND "offers"."amount_off" BETWEEN 100 AND 5000000 AND "offers"."discount_bps" IS NULL));--> statement-breakpoint
-- Hand-appended: bookings made with the earlier percentage-only offers keep their snapshot, now typed.
-- Existing offers default to PERCENT above and keep their discount_bps, so they keep working unchanged.
UPDATE "bookings" SET "offer_discount_type" = 'PERCENT' WHERE "offer_discount_bps" IS NOT NULL AND "offer_discount_type" IS NULL;
