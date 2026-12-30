CREATE TYPE "public"."computer_platform" AS ENUM('windows', 'macos', 'linux', 'other');--> statement-breakpoint
CREATE TYPE "public"."environment_status" AS ENUM('starting', 'running', 'failed', 'stopped');--> statement-breakpoint
CREATE TABLE "computers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"key" uuid NOT NULL,
	"name" text NOT NULL,
	"platform" "computer_platform" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "computers_user_id_key_unique" UNIQUE("user_id","key")
);
--> statement-breakpoint
CREATE TABLE "environment_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"computer_id" uuid NOT NULL,
	"run_id" uuid,
	"folder_name" text NOT NULL,
	"passed" boolean NOT NULL,
	"items" jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_environments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"computer_id" uuid NOT NULL,
	"run_id" uuid,
	"folder_name" text NOT NULL,
	"is_own" boolean DEFAULT false NOT NULL,
	"status" "environment_status" NOT NULL,
	"services" jsonb NOT NULL,
	"shares_database" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_environments_stopped" CHECK (("run_environments"."status" = 'stopped') = ("run_environments"."stopped_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "environment_check" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "computers" ADD CONSTRAINT "computers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_checks" ADD CONSTRAINT "environment_checks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_checks" ADD CONSTRAINT "environment_checks_computer_id_computers_id_fk" FOREIGN KEY ("computer_id") REFERENCES "public"."computers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_checks" ADD CONSTRAINT "environment_checks_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_environments" ADD CONSTRAINT "run_environments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_environments" ADD CONSTRAINT "run_environments_computer_id_computers_id_fk" FOREIGN KEY ("computer_id") REFERENCES "public"."computers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_environments" ADD CONSTRAINT "run_environments_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "environment_checks_project_id_computer_id_checked_at_idx" ON "environment_checks" USING btree ("project_id","computer_id","checked_at");--> statement-breakpoint
CREATE INDEX "environment_checks_computer_id_idx" ON "environment_checks" USING btree ("computer_id");--> statement-breakpoint
CREATE INDEX "environment_checks_run_id_checked_at_idx" ON "environment_checks" USING btree ("run_id","checked_at");--> statement-breakpoint
CREATE INDEX "run_environments_project_id_computer_id_started_at_idx" ON "run_environments" USING btree ("project_id","computer_id","started_at");--> statement-breakpoint
CREATE INDEX "run_environments_computer_id_idx" ON "run_environments" USING btree ("computer_id");--> statement-breakpoint
CREATE INDEX "run_environments_run_id_idx" ON "run_environments" USING btree ("run_id");