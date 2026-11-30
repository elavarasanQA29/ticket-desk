CREATE TABLE "status_names" (
	"organization_id" text NOT NULL,
	"status" text NOT NULL,
	"name" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "status_names_organization_id_status_pk" PRIMARY KEY("organization_id","status")
);
--> statement-breakpoint
ALTER TABLE "status_names" ADD CONSTRAINT "status_names_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_names" ADD CONSTRAINT "status_names_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Hide the table from Supabase's REST API, like every other table (see 0001_enable_rls.sql).
ALTER TABLE "status_names" ENABLE ROW LEVEL SECURITY;