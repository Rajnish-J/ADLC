CREATE TYPE "public"."debug_session_status" AS ENUM('collecting', 'diagnosing', 'diagnosed', 'resolved', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."debug_trigger" AS ENUM('tests_failed', 'person', 'agent');--> statement-breakpoint
CREATE TABLE "debug_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"step_id" text,
	"test_run_id" uuid,
	"trigger" "debug_trigger" NOT NULL,
	"status" "debug_session_status" DEFAULT 'collecting' NOT NULL,
	"started_by" uuid,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "diagnoses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"timeline" jsonb NOT NULL,
	"causes" jsonb NOT NULL,
	"model" text,
	"no_ai_reason" text,
	"tokens_in" integer,
	"tokens_out" integer,
	"verdict" text,
	"right_cause" integer,
	"rated_by" uuid,
	"rated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "diagnoses_session_id_version_unique" UNIQUE("session_id","version"),
	CONSTRAINT "diagnoses_model_or_reason" CHECK (("diagnoses"."model" is null) <> ("diagnoses"."no_ai_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "test_results" (
	"test_run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"name" text,
	"file" text,
	"line" integer,
	"status" text NOT NULL,
	"duration_ms" integer,
	"retries" integer DEFAULT 0 NOT NULL,
	"error" text,
	"stack" text,
	"signature" text,
	CONSTRAINT "test_results_test_run_id_seq_pk" PRIMARY KEY("test_run_id","seq")
);
--> statement-breakpoint
CREATE TABLE "test_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"step_id" text,
	"runner" text NOT NULL,
	"name" text NOT NULL,
	"command" text,
	"commit_sha" text,
	"tree_hash" text,
	"passed" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"broken" integer DEFAULT 0 NOT NULL,
	"exit_code" integer,
	"problem" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "debug_sessions" ADD CONSTRAINT "debug_sessions_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debug_sessions" ADD CONSTRAINT "debug_sessions_test_run_id_test_runs_id_fk" FOREIGN KEY ("test_run_id") REFERENCES "public"."test_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debug_sessions" ADD CONSTRAINT "debug_sessions_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debug_sessions" ADD CONSTRAINT "debug_sessions_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_session_id_debug_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."debug_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_rated_by_users_id_fk" FOREIGN KEY ("rated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_results" ADD CONSTRAINT "test_results_test_run_id_test_runs_id_fk" FOREIGN KEY ("test_run_id") REFERENCES "public"."test_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "debug_sessions_run_id_created_at_idx" ON "debug_sessions" USING btree ("run_id","created_at");--> statement-breakpoint
CREATE INDEX "debug_sessions_test_run_id_idx" ON "debug_sessions" USING btree ("test_run_id");--> statement-breakpoint
CREATE INDEX "debug_sessions_open_idx" ON "debug_sessions" USING btree ("updated_at") WHERE "debug_sessions"."status" in ('collecting', 'diagnosing');--> statement-breakpoint
CREATE INDEX "diagnoses_expires_at_idx" ON "diagnoses" USING btree ("expires_at") WHERE "diagnoses"."expires_at" is not null;--> statement-breakpoint
CREATE INDEX "test_results_signature_idx" ON "test_results" USING btree ("signature") WHERE "test_results"."signature" is not null;--> statement-breakpoint
CREATE INDEX "test_runs_run_id_started_at_idx" ON "test_runs" USING btree ("run_id","started_at");--> statement-breakpoint
CREATE INDEX "test_runs_expires_at_idx" ON "test_runs" USING btree ("expires_at") WHERE "test_runs"."expires_at" is not null;