CREATE TYPE "public"."code_certainty" AS ENUM('certain', 'likely');--> statement-breakpoint
CREATE TYPE "public"."code_edge_kind" AS ENUM('imports', 'calls', 'tests', 'routes_to', 'uses_table', 'changes_with');--> statement-breakpoint
CREATE TYPE "public"."code_index_status" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."code_index_trigger" AS ENUM('sync', 'rebuild', 'settings');--> statement-breakpoint
CREATE TYPE "public"."code_symbol_kind" AS ENUM('function', 'class', 'method', 'constant', 'type', 'component', 'table');--> statement-breakpoint
CREATE TYPE "public"."context_choice" AS ENUM('pin', 'remove');--> statement-breakpoint
CREATE TYPE "public"."context_purpose" AS ENUM('plan', 'implement', 'review');--> statement-breakpoint
CREATE TABLE "code_blobs" (
	"repository_id" uuid NOT NULL,
	"sha" text NOT NULL,
	"language" text,
	"problem" text,
	"facts" jsonb NOT NULL,
	"reader" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "code_blobs_repository_id_sha_pk" PRIMARY KEY("repository_id","sha")
);
--> statement-breakpoint
CREATE TABLE "code_chunks" (
	"repository_id" uuid NOT NULL,
	"sha" text NOT NULL,
	"position" integer NOT NULL,
	"start_line" integer NOT NULL,
	"end_line" integer NOT NULL,
	"search" "tsvector" NOT NULL,
	"embedding" halfvec(1536),
	"embedding_model" text,
	CONSTRAINT "code_chunks_repository_id_sha_position_pk" PRIMARY KEY("repository_id","sha","position"),
	CONSTRAINT "code_chunks_lines" CHECK ("code_chunks"."start_line" >= 1 and "code_chunks"."end_line" >= "code_chunks"."start_line"),
	CONSTRAINT "code_chunks_embedding_complete" CHECK (("code_chunks"."embedding" is null) = ("code_chunks"."embedding_model" is null))
);
--> statement-breakpoint
CREATE TABLE "code_edges" (
	"branch_id" uuid NOT NULL,
	"kind" "code_edge_kind" NOT NULL,
	"from_path" text NOT NULL,
	"from_symbol" text DEFAULT '' NOT NULL,
	"to_path" text NOT NULL,
	"to_symbol" text DEFAULT '' NOT NULL,
	"certainty" "code_certainty" NOT NULL,
	"times" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "code_edges_pk" PRIMARY KEY("branch_id","from_path","from_symbol","kind","to_path","to_symbol")
);
--> statement-breakpoint
CREATE TABLE "code_index_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repository_id" uuid NOT NULL,
	"branch" text NOT NULL,
	"trigger" "code_index_trigger" NOT NULL,
	"status" "code_index_status" DEFAULT 'queued' NOT NULL,
	"commit_sha" text,
	"stats" jsonb,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "code_symbols" (
	"repository_id" uuid NOT NULL,
	"sha" text NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"container" text,
	"kind" "code_symbol_kind" NOT NULL,
	"signature" text NOT NULL,
	"start_line" integer NOT NULL,
	"end_line" integer NOT NULL,
	"exported" boolean NOT NULL,
	CONSTRAINT "code_symbols_repository_id_sha_position_pk" PRIMARY KEY("repository_id","sha","position"),
	CONSTRAINT "code_symbols_lines" CHECK ("code_symbols"."start_line" >= 1 and "code_symbols"."end_line" >= "code_symbols"."start_line")
);
--> statement-breakpoint
CREATE TABLE "context_choices" (
	"story_id" uuid NOT NULL,
	"path" text NOT NULL,
	"symbol" text DEFAULT '' NOT NULL,
	"choice" "context_choice" NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "context_choices_story_id_path_symbol_pk" PRIMARY KEY("story_id","path","symbol")
);
--> statement-breakpoint
CREATE TABLE "context_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"run_id" uuid,
	"step_id" text,
	"story_id" uuid,
	"user_id" uuid,
	"purpose" "context_purpose" NOT NULL,
	"task" text NOT NULL,
	"branch" text NOT NULL,
	"commit_sha" text NOT NULL,
	"search" text NOT NULL,
	"budget" integer NOT NULL,
	"tokens" integer NOT NULL,
	"pieces" jsonb NOT NULL,
	"left_out" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "context_packages_run_and_step" CHECK (("context_packages"."run_id" is null) = ("context_packages"."step_id" is null)),
	CONSTRAINT "context_packages_within_budget" CHECK ("context_packages"."tokens" <= "context_packages"."budget")
);
--> statement-breakpoint
ALTER TABLE "repo_branches" ADD COLUMN "code_indexed_sha" text;--> statement-breakpoint
ALTER TABLE "repo_branches" ADD COLUMN "code_indexed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "code_blobs" ADD CONSTRAINT "code_blobs_repository_id_project_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."project_repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_blobs" ADD CONSTRAINT "code_blobs_repository_id_sha_repo_blobs_repository_id_sha_fk" FOREIGN KEY ("repository_id","sha") REFERENCES "public"."repo_blobs"("repository_id","sha") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_chunks" ADD CONSTRAINT "code_chunks_repository_id_project_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."project_repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_chunks" ADD CONSTRAINT "code_chunks_repository_id_sha_code_blobs_repository_id_sha_fk" FOREIGN KEY ("repository_id","sha") REFERENCES "public"."code_blobs"("repository_id","sha") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_edges" ADD CONSTRAINT "code_edges_branch_id_repo_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."repo_branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_index_jobs" ADD CONSTRAINT "code_index_jobs_repository_id_project_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."project_repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_index_jobs" ADD CONSTRAINT "code_index_jobs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_symbols" ADD CONSTRAINT "code_symbols_repository_id_project_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."project_repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_symbols" ADD CONSTRAINT "code_symbols_repository_id_sha_code_blobs_repository_id_sha_fk" FOREIGN KEY ("repository_id","sha") REFERENCES "public"."code_blobs"("repository_id","sha") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_choices" ADD CONSTRAINT "context_choices_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_choices" ADD CONSTRAINT "context_choices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_packages" ADD CONSTRAINT "context_packages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_packages" ADD CONSTRAINT "context_packages_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_packages" ADD CONSTRAINT "context_packages_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_packages" ADD CONSTRAINT "context_packages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "code_chunks_search_idx" ON "code_chunks" USING gin ("search");--> statement-breakpoint
CREATE INDEX "code_chunks_embedding_idx" ON "code_chunks" USING hnsw ("embedding" halfvec_cosine_ops);--> statement-breakpoint
CREATE INDEX "code_edges_branch_id_to_path_to_symbol_idx" ON "code_edges" USING btree ("branch_id","to_path","to_symbol");--> statement-breakpoint
CREATE INDEX "code_index_jobs_repository_id_created_at_idx" ON "code_index_jobs" USING btree ("repository_id","created_at");--> statement-breakpoint
CREATE INDEX "code_index_jobs_open_idx" ON "code_index_jobs" USING btree ("status","created_at") WHERE "code_index_jobs"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "code_symbols_repository_id_name_idx" ON "code_symbols" USING btree ("repository_id",lower("name") text_pattern_ops);--> statement-breakpoint
CREATE INDEX "context_packages_project_id_created_at_idx" ON "context_packages" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "context_packages_story_id_idx" ON "context_packages" USING btree ("story_id");--> statement-breakpoint
CREATE UNIQUE INDEX "context_packages_run_id_step_id_purpose_unique" ON "context_packages" USING btree ("run_id","step_id","purpose");--> statement-breakpoint
CREATE INDEX "repo_files_branch_id_blob_sha_idx" ON "repo_files" USING btree ("branch_id","blob_sha");