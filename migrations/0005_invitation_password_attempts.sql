CREATE TABLE "invitation_password_attempts" (
	"user_id" text PRIMARY KEY NOT NULL,
	"window_expires_at" bigint NOT NULL,
	"attempt_count" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitation_password_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invitation_password_attempts" ADD CONSTRAINT "invitation_password_attempts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;