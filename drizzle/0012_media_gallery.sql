CREATE TYPE "public"."media_kind" AS ENUM('IMAGE', 'VIDEO');--> statement-breakpoint
CREATE TABLE "media_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "media_kind" NOT NULL,
	"url" text NOT NULL,
	"pathname" varchar(400) NOT NULL,
	"content_type" varchar(100) NOT NULL,
	"size_bytes" integer NOT NULL,
	"width" integer,
	"height" integer,
	"caption" varchar(200),
	"alt_text" varchar(200),
	"is_published" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_items_pathname_unique" UNIQUE("pathname"),
	CONSTRAINT "media_items_size" CHECK ("media_items"."size_bytes" > 0),
	CONSTRAINT "media_items_dimensions" CHECK (("media_items"."width" IS NULL OR "media_items"."width" > 0) AND ("media_items"."height" IS NULL OR "media_items"."height" > 0))
);
--> statement-breakpoint
ALTER TABLE "media_items" ADD CONSTRAINT "media_items_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_items_public_idx" ON "media_items" USING btree ("is_published","sort_order");