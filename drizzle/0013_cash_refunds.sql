CREATE TYPE "public"."cash_refund_status" AS ENUM('PENDING', 'COMPLETED');--> statement-breakpoint
CREATE TABLE "cash_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"payment_id" uuid,
	"original_payment_reference" varchar(100),
	"original_amount" integer NOT NULL,
	"amount" integer NOT NULL,
	"method" "payment_method" DEFAULT 'CASH' NOT NULL,
	"status" "cash_refund_status" DEFAULT 'PENDING' NOT NULL,
	"refunded_on" date,
	"reason" varchar(300) NOT NULL,
	"notes" text,
	"recorded_by_id" uuid,
	"completed_by_id" uuid,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_refunds_booking_id_unique" UNIQUE("booking_id"),
	CONSTRAINT "cash_refunds_amount" CHECK ("cash_refunds"."amount" > 0 AND "cash_refunds"."amount" <= "cash_refunds"."original_amount"),
	CONSTRAINT "cash_refunds_method_cash" CHECK ("cash_refunds"."method" = 'CASH'),
	CONSTRAINT "cash_refunds_completed" CHECK (("cash_refunds"."status" = 'COMPLETED') = ("cash_refunds"."refunded_on" IS NOT NULL AND "cash_refunds"."completed_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "cash_refunds" ADD CONSTRAINT "cash_refunds_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_refunds" ADD CONSTRAINT "cash_refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_refunds" ADD CONSTRAINT "cash_refunds_recorded_by_id_users_id_fk" FOREIGN KEY ("recorded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_refunds" ADD CONSTRAINT "cash_refunds_completed_by_id_users_id_fk" FOREIGN KEY ("completed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_refunds_status_idx" ON "cash_refunds" USING btree ("status");--> statement-breakpoint
CREATE INDEX "cash_refunds_payment_idx" ON "cash_refunds" USING btree ("payment_id");