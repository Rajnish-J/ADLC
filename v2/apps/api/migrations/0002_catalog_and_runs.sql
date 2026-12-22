CREATE SCHEMA "orchestrator";
--> statement-breakpoint
CREATE TYPE "public"."catalog_source" AS ENUM('builtin', 'platform', 'repository');--> statement-breakpoint
CREATE TYPE "public"."execution_target" AS ENUM('local', 'server');--> statement-breakpoint
CREATE TYPE "public"."run_driver" AS ENUM('extension', 'orchestrator');--> statement-breakpoint
CREATE TYPE "public"."run_origin" AS ENUM('extension', 'server', 'web');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('requested', 'queued', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."run_step_status" AS ENUM('running', 'succeeded', 'failed', 'skipped', 'blocked');--> statement-breakpoint
CREATE TYPE "public"."step_assignment_status" AS ENUM('pending', 'delivered', 'submitted', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."step_phase" AS ENUM('plan', 'execute');--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"source" "catalog_source" NOT NULL,
	"project_id" uuid,
	"branch" text,
	"source_path" text,
	"content_hash" text,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"min_project_role" "project_role",
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stage" text NOT NULL,
	"execution_target" "execution_target" DEFAULT 'local' NOT NULL,
	"tools" text[] DEFAULT '{}' NOT NULL,
	"model" text,
	CONSTRAINT "agents_project_id_branch_slug_unique" UNIQUE NULLS NOT DISTINCT("project_id","branch","slug"),
	CONSTRAINT "agents_builtin_has_no_project" CHECK (("agents"."source" = 'builtin') = ("agents"."project_id" is null)),
	CONSTRAINT "agents_repository_has_branch" CHECK (("agents"."source" = 'repository') = ("agents"."branch" is not null))
);
--> statement-breakpoint
CREATE TABLE "project_agents" (
	"project_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_agents_project_id_agent_id_pk" PRIMARY KEY("project_id","agent_id")
);
--> statement-breakpoint
CREATE TABLE "run_changes" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"branch" text,
	"base_sha" text,
	"head_sha" text,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"additions" integer DEFAULT 0 NOT NULL,
	"deletions" integer DEFAULT 0 NOT NULL,
	"commits" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"patch" text,
	"patch_truncated" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_evaluations" (
	"run_id" uuid NOT NULL,
	"step_id" text NOT NULL,
	"evaluator" text NOT NULL,
	"score" double precision,
	"threshold" double precision,
	"pass" boolean NOT NULL,
	"required" boolean NOT NULL,
	"reason" text,
	"tokens_in" integer,
	"tokens_out" integer,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_evaluations_run_id_step_id_evaluator_pk" PRIMARY KEY("run_id","step_id","evaluator")
);
--> statement-breakpoint
CREATE TABLE "run_events" (
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"type" text NOT NULL,
	"step_id" text,
	"agent_name" text,
	"skill" text,
	"tool" text,
	"path" text,
	"summary" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "run_events_run_id_seq_pk" PRIMARY KEY("run_id","seq")
);
--> statement-breakpoint
CREATE TABLE "run_feedback" (
	"run_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"rating" smallint NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_feedback_run_id_user_id_pk" PRIMARY KEY("run_id","user_id"),
	CONSTRAINT "run_feedback_rating" CHECK ("run_feedback"."rating" in (1, -1))
);
--> statement-breakpoint
CREATE TABLE "run_steps" (
	"run_id" uuid NOT NULL,
	"step_id" text NOT NULL,
	"seq" integer NOT NULL,
	"node_id" text NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"status" "run_step_status" NOT NULL,
	"agent_slug" text,
	"skills" text[] DEFAULT '{}' NOT NULL,
	"skills_used" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"harness" text,
	"model" text,
	"plan" text,
	"output" text,
	"error" text,
	"approval" jsonb,
	"gate_pass" boolean,
	"gate_reason" text,
	"changed_files" text[] DEFAULT '{}' NOT NULL,
	"tool_calls" integer,
	"tokens_in" integer,
	"tokens_out" integer,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "run_steps_run_id_step_id_pk" PRIMARY KEY("run_id","step_id")
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workflow_id" uuid,
	"workflow_version" integer,
	"workflow_name" text NOT NULL,
	"spec_snapshot" jsonb NOT NULL,
	"driver" "run_driver" NOT NULL,
	"origin" "run_origin" NOT NULL,
	"status" "run_status" NOT NULL,
	"user_id" uuid,
	"harness" text,
	"model" text,
	"client_id" text,
	"prompt" text,
	"pending_approval" jsonb,
	"error" text,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"source" "catalog_source" NOT NULL,
	"project_id" uuid,
	"branch" text,
	"source_path" text,
	"content_hash" text,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"min_project_role" "project_role",
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skills_project_id_branch_slug_unique" UNIQUE NULLS NOT DISTINCT("project_id","branch","slug"),
	CONSTRAINT "skills_builtin_has_no_project" CHECK (("skills"."source" = 'builtin') = ("skills"."project_id" is null)),
	CONSTRAINT "skills_repository_has_branch" CHECK (("skills"."source" = 'repository') = ("skills"."branch" is not null))
);
--> statement-breakpoint
CREATE TABLE "step_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"step_id" text NOT NULL,
	"node_id" text NOT NULL,
	"phase" "step_phase" NOT NULL,
	"harness" text NOT NULL,
	"status" "step_assignment_status" DEFAULT 'pending' NOT NULL,
	"payload" jsonb NOT NULL,
	"result" jsonb,
	"interrupt_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	CONSTRAINT "step_assignments_run_id_step_id_phase_unique" UNIQUE("run_id","step_id","phase")
);
--> statement-breakpoint
CREATE TABLE "workflows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"spec" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agents" ADD CONSTRAINT "project_agents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agents" ADD CONSTRAINT "project_agents_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_changes" ADD CONSTRAINT "run_changes_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_evaluations" ADD CONSTRAINT "run_evaluations_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_events" ADD CONSTRAINT "run_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_feedback" ADD CONSTRAINT "run_feedback_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_feedback" ADD CONSTRAINT "run_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_steps" ADD CONSTRAINT "run_steps_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_assignments" ADD CONSTRAINT "step_assignments_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_agents_agent_id_idx" ON "project_agents" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "run_feedback_user_id_idx" ON "run_feedback" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "runs_project_id_status_idx" ON "runs" USING btree ("project_id","status");--> statement-breakpoint
CREATE INDEX "runs_project_id_created_at_idx" ON "runs" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "runs_user_id_status_idx" ON "runs" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "runs_workflow_id_idx" ON "runs" USING btree ("workflow_id");--> statement-breakpoint
CREATE INDEX "step_assignments_run_id_status_idx" ON "step_assignments" USING btree ("run_id","status");--> statement-breakpoint
CREATE INDEX "workflows_project_id_idx" ON "workflows" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workflows_one_default_per_project" ON "workflows" USING btree ("project_id") WHERE "workflows"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "workflows_template_name_unique" ON "workflows" USING btree ("name") WHERE "workflows"."project_id" is null;