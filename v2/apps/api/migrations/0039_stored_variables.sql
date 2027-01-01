CREATE TABLE "stored_variables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_secret" boolean NOT NULL,
	"value_enc" text NOT NULL,
	"value_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stored_variables_value_encrypted" CHECK ("stored_variables"."value_enc" like 'v2:%')
);
--> statement-breakpoint
ALTER TABLE "stored_variables" ADD CONSTRAINT "stored_variables_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stored_variables_project_id_name_unique" ON "stored_variables" USING btree ("project_id","name");