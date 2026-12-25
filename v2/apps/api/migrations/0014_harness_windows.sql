CREATE TABLE "harness_windows" (
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"harnesses" text[] NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "harness_windows_user_id_client_id_pk" PRIMARY KEY("user_id","client_id")
);
--> statement-breakpoint
ALTER TABLE "harness_windows" ADD CONSTRAINT "harness_windows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;