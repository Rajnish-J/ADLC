CREATE TYPE "public"."run_purpose" AS ENUM('work', 'benchmark');--> statement-breakpoint
CREATE TABLE "benchmark_setups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"benchmark_id" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"label" text NOT NULL,
	"harness" text NOT NULL,
	"workflow_id" uuid,
	"workflow_name" text NOT NULL,
	"workflow_version" integer NOT NULL,
	"agents_hash" text NOT NULL,
	"model" text,
	CONSTRAINT "benchmark_setups_benchmark_id_seq_unique" UNIQUE("benchmark_id","seq")
);
--> statement-breakpoint
CREATE TABLE "benchmark_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"text" text NOT NULL,
	"start_commit" text NOT NULL,
	"solution_commit" text NOT NULL,
	"test_files" text[] DEFAULT '{}' NOT NULL,
	"commands" text[] NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "benchmark_tries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"benchmark_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"setup_id" uuid NOT NULL,
	"number" smallint NOT NULL,
	"seq" integer NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"run_id" uuid,
	"reason" text,
	"judge" jsonb,
	"working_ms" integer,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "benchmark_tries_one_of_each" UNIQUE("benchmark_id","task_id","setup_id","number"),
	CONSTRAINT "benchmark_tries_benchmark_id_seq_unique" UNIQUE("benchmark_id","seq"),
	CONSTRAINT "benchmark_tries_run_id_unique" UNIQUE("run_id")
);
--> statement-breakpoint
CREATE TABLE "benchmarks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"tries" smallint NOT NULL,
	"with_judge" boolean DEFAULT false NOT NULL,
	"tasks" jsonb NOT NULL,
	"created_by" uuid,
	"client_id" text,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "guidelines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" uuid,
	"text" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guidelines_project_id_user_id_unique" UNIQUE NULLS NOT DISTINCT("project_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" uuid,
	"rules" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policies_project_id_user_id_unique" UNIQUE NULLS NOT DISTINCT("project_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "policy_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"path" text NOT NULL,
	"fingerprint" text,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	CONSTRAINT "policy_exceptions_secret_is_named" CHECK ("policy_exceptions"."kind" <> 'secrets' or "policy_exceptions"."fingerprint" is not null)
);
--> statement-breakpoint
CREATE TABLE "policy_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"step_id" text,
	"rule_id" uuid NOT NULL,
	"layer" text NOT NULL,
	"rule" jsonb NOT NULL,
	"version" integer NOT NULL,
	"outcome" text NOT NULL,
	"how" text NOT NULL,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"reason" text,
	"decision" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_results_run_id_step_id_rule_id_how_unique" UNIQUE NULLS NOT DISTINCT("run_id","step_id","rule_id","how")
);
--> statement-breakpoint
ALTER TABLE "harness_windows" ADD COLUMN "features" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "purpose" "run_purpose" DEFAULT 'work' NOT NULL;--> statement-breakpoint
ALTER TABLE "benchmark_setups" ADD CONSTRAINT "benchmark_setups_benchmark_id_benchmarks_id_fk" FOREIGN KEY ("benchmark_id") REFERENCES "public"."benchmarks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_setups" ADD CONSTRAINT "benchmark_setups_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_tasks" ADD CONSTRAINT "benchmark_tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_tasks" ADD CONSTRAINT "benchmark_tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_tries" ADD CONSTRAINT "benchmark_tries_benchmark_id_benchmarks_id_fk" FOREIGN KEY ("benchmark_id") REFERENCES "public"."benchmarks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_tries" ADD CONSTRAINT "benchmark_tries_setup_id_benchmark_setups_id_fk" FOREIGN KEY ("setup_id") REFERENCES "public"."benchmark_setups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmark_tries" ADD CONSTRAINT "benchmark_tries_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmarks" ADD CONSTRAINT "benchmarks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benchmarks" ADD CONSTRAINT "benchmarks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guidelines" ADD CONSTRAINT "guidelines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guidelines" ADD CONSTRAINT "guidelines_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guidelines" ADD CONSTRAINT "guidelines_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_exceptions" ADD CONSTRAINT "policy_exceptions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_exceptions" ADD CONSTRAINT "policy_exceptions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_exceptions" ADD CONSTRAINT "policy_exceptions_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_results" ADD CONSTRAINT "policy_results_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_results" ADD CONSTRAINT "policy_results_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "benchmark_setups_workflow_id_idx" ON "benchmark_setups" USING btree ("workflow_id");--> statement-breakpoint
CREATE INDEX "benchmark_tasks_project_id_created_at_idx" ON "benchmark_tasks" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "benchmark_tries_setup_id_idx" ON "benchmark_tries" USING btree ("setup_id");--> statement-breakpoint
CREATE INDEX "benchmarks_project_id_created_at_idx" ON "benchmarks" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "guidelines_user_id_idx" ON "guidelines" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "policies_user_id_idx" ON "policies" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "policy_exceptions_project_id_created_at_idx" ON "policy_exceptions" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "runs_project_id_purpose_finished_at_idx" ON "runs" USING btree ("project_id","purpose","finished_at");