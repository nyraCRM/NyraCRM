CREATE TABLE "record_layout_bubbles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" text NOT NULL,
	"title" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "record_layout_role_assignments" (
	"entity_type" text NOT NULL,
	"role" text NOT NULL,
	"layout_id" uuid NOT NULL,
	CONSTRAINT "record_layout_role_assignments_entity_type_role_pk" PRIMARY KEY("entity_type","role")
);
--> statement-breakpoint
CREATE TABLE "record_layouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" text NOT NULL,
	"name" text NOT NULL,
	"layout" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "record_layout_bubbles" ADD CONSTRAINT "record_layout_bubbles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_layout_role_assignments" ADD CONSTRAINT "record_layout_role_assignments_layout_id_record_layouts_id_fk" FOREIGN KEY ("layout_id") REFERENCES "public"."record_layouts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_layouts" ADD CONSTRAINT "record_layouts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;