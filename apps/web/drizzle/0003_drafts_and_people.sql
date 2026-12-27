CREATE TABLE "contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"target_id" uuid NOT NULL,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"why" text,
	"notes" text,
	"profile_url" text,
	"source_url" text,
	"email" text,
	"email_kind" text,
	"origin" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"wanted" boolean DEFAULT false NOT NULL,
	"accepted_at" timestamp with time zone,
	"replied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contact" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"contact_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"flags" jsonb NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "job_one_live_per_target";--> statement-breakpoint
ALTER TABLE "job" ADD COLUMN "activity" text;--> statement-breakpoint
ALTER TABLE "target" ADD COLUMN "role" jsonb;--> statement-breakpoint
ALTER TABLE "target" ADD COLUMN "application" jsonb;--> statement-breakpoint
ALTER TABLE "target" ADD COLUMN "applied_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "telegram_link" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_target_id_target_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."target"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contact_target" ON "contact" USING btree ("target_id","position");--> statement-breakpoint
CREATE INDEX "contact_user" ON "contact" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "message_one_per_kind" ON "message" USING btree ("contact_id","kind");--> statement-breakpoint
CREATE INDEX "message_user" ON "message" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "job_one_live_per_kind" ON "job" USING btree ("target_id","type") WHERE status in ('queued', 'running', 'waiting');