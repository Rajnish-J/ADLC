CREATE TABLE "web_access" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"allowed_domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"search_provider" text,
	"search_key_enc" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "web_access_search_key_encrypted" CHECK ("web_access"."search_key_enc" like 'v2:%'),
	CONSTRAINT "web_access_search_complete" CHECK (("web_access"."search_provider" is null) = ("web_access"."search_key_enc" is null))
);
--> statement-breakpoint
ALTER TABLE "web_access" ADD CONSTRAINT "web_access_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_access" ADD CONSTRAINT "web_access_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;