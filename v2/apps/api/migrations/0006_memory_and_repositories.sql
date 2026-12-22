CREATE TYPE "public"."git_provider" AS ENUM('github');--> statement-breakpoint
CREATE TYPE "public"."memory_kind" AS ENUM('note', 'decision', 'convention', 'learning', 'summary');--> statement-breakpoint
CREATE TYPE "public"."memory_scope" AS ENUM('story', 'project');--> statement-breakpoint
CREATE TYPE "public"."memory_source" AS ENUM('manual', 'run', 'story_done', 'promotion', 'profile');--> statement-breakpoint
CREATE TYPE "public"."memory_status" AS ENUM('proposed', 'accepted', 'rejected', 'archived');--> statement-breakpoint
CREATE TYPE "public"."repo_entry_type" AS ENUM('file', 'dir');--> statement-breakpoint
CREATE TYPE "public"."repo_file_status" AS ENUM('stored', 'binary', 'too_large', 'non_utf8', 'secret', 'submodule', 'symlink');--> statement-breakpoint
CREATE TYPE "public"."repo_status" AS ENUM('queued', 'syncing', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."repo_sync_status" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."repo_sync_trigger" AS ENUM('link', 'manual', 'branch', 'commit', 'startup');--> statement-breakpoint
CREATE TABLE "git_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"provider" "git_provider" DEFAULT 'github' NOT NULL,
	"owner" text,
	"name" text NOT NULL,
	"credential_enc" text NOT NULL,
	"credential_hint" text NOT NULL,
	"account" text,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "git_connections_credential_encrypted" CHECK ("git_connections"."credential_enc" like 'v1:%'),
	CONSTRAINT "git_connections_credential_hint_short" CHECK (char_length("git_connections"."credential_hint") between 1 and 4)
);
--> statement-breakpoint
CREATE TABLE "memory_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"scope" "memory_scope" NOT NULL,
	"story_id" uuid,
	"kind" "memory_kind" DEFAULT 'note' NOT NULL,
	"status" "memory_status" DEFAULT 'accepted' NOT NULL,
	"title" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"file_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" "memory_source" DEFAULT 'manual' NOT NULL,
	"source_ref" text,
	"promoted_from_id" uuid,
	"run_id" uuid,
	"created_by" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_comment" text,
	"embedding" vector(1536),
	"embedding_model" text,
	"embedding_hash" text,
	"embedded_at" timestamp with time zone,
	"search" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', coalesce("title", '') || ' ' || coalesce("content", ''))) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_items_embedding_complete" CHECK (("memory_items"."embedding" is null) = ("memory_items"."embedding_model" is null)
        and ("memory_items"."embedding" is null) = ("memory_items"."embedding_hash" is null)
        and ("memory_items"."embedding" is null) = ("memory_items"."embedded_at" is null))
);
--> statement-breakpoint
CREATE TABLE "project_repositories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"provider" "git_provider" DEFAULT 'github' NOT NULL,
	"owner" text NOT NULL,
	"name" text NOT NULL,
	"default_branch" text,
	"default_branch_pinned" boolean DEFAULT false NOT NULL,
	"connection_id" uuid,
	"status" "repo_status" DEFAULT 'queued' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_repositories_project_id_unique" UNIQUE("project_id")
);
--> statement-breakpoint
CREATE TABLE "repo_blobs" (
	"repository_id" uuid NOT NULL,
	"sha" text NOT NULL,
	"size" integer NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repo_blobs_repository_id_sha_pk" PRIMARY KEY("repository_id","sha")
);
--> statement-breakpoint
CREATE TABLE "repo_branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repository_id" uuid NOT NULL,
	"name" text NOT NULL,
	"remote_sha" text NOT NULL,
	"indexed_sha" text,
	"indexed_at" timestamp with time zone,
	"is_default" boolean DEFAULT false NOT NULL,
	"commit_message" text,
	"commit_author" text,
	"committed_at" timestamp with time zone,
	"file_count" integer DEFAULT 0 NOT NULL,
	"ignored_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "repo_branches_repository_id_name_unique" UNIQUE("repository_id","name")
);
--> statement-breakpoint
CREATE TABLE "repo_file_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repository_id" uuid NOT NULL,
	"branch" text NOT NULL,
	"path" text NOT NULL,
	"user_id" uuid NOT NULL,
	"base_blob_sha" text NOT NULL,
	"content" text NOT NULL,
	"conflict_blob_sha" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repo_file_drafts_repository_id_branch_path_user_id_unique" UNIQUE("repository_id","branch","path","user_id"),
	CONSTRAINT "repo_file_drafts_conflict_differs" CHECK ("repo_file_drafts"."conflict_blob_sha" <> "repo_file_drafts"."base_blob_sha")
);
--> statement-breakpoint
CREATE TABLE "repo_files" (
	"branch_id" uuid NOT NULL,
	"path" text NOT NULL,
	"dir" text NOT NULL,
	"name" text NOT NULL,
	"type" "repo_entry_type" NOT NULL,
	"mode" text NOT NULL,
	"blob_sha" text,
	"size" integer DEFAULT 0 NOT NULL,
	"status" "repo_file_status",
	CONSTRAINT "repo_files_branch_id_path_pk" PRIMARY KEY("branch_id","path"),
	CONSTRAINT "repo_files_only_files_have_blob" CHECK (("repo_files"."type" = 'dir') = ("repo_files"."blob_sha" is null)),
	CONSTRAINT "repo_files_only_files_have_status" CHECK (("repo_files"."type" = 'dir') = ("repo_files"."status" is null))
);
--> statement-breakpoint
CREATE TABLE "repo_syncs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repository_id" uuid NOT NULL,
	"trigger" "repo_sync_trigger" NOT NULL,
	"branch" text,
	"status" "repo_sync_status" DEFAULT 'queued' NOT NULL,
	"requested_by" uuid,
	"stats" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "git_connections" ADD CONSTRAINT "git_connections_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "git_connections" ADD CONSTRAINT "git_connections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_promoted_from_id_memory_items_id_fk" FOREIGN KEY ("promoted_from_id") REFERENCES "public"."memory_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_repositories" ADD CONSTRAINT "project_repositories_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_repositories" ADD CONSTRAINT "project_repositories_connection_id_git_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."git_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_repositories" ADD CONSTRAINT "project_repositories_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repo_blobs" ADD CONSTRAINT "repo_blobs_repository_id_project_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."project_repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repo_branches" ADD CONSTRAINT "repo_branches_repository_id_project_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."project_repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repo_file_drafts" ADD CONSTRAINT "repo_file_drafts_repository_id_project_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."project_repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repo_file_drafts" ADD CONSTRAINT "repo_file_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repo_files" ADD CONSTRAINT "repo_files_branch_id_repo_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."repo_branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repo_syncs" ADD CONSTRAINT "repo_syncs_repository_id_project_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."project_repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repo_syncs" ADD CONSTRAINT "repo_syncs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "git_connections_org_id_provider_owner_idx" ON "git_connections" USING btree ("org_id","provider",lower(coalesce("owner", '')));--> statement-breakpoint
CREATE INDEX "memory_items_project_id_scope_status_idx" ON "memory_items" USING btree ("project_id","scope","status");--> statement-breakpoint
CREATE INDEX "memory_items_story_id_idx" ON "memory_items" USING btree ("story_id");--> statement-breakpoint
CREATE INDEX "memory_items_run_id_idx" ON "memory_items" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "memory_items_search_idx" ON "memory_items" USING gin ("search");--> statement-breakpoint
CREATE INDEX "memory_items_embedding_idx" ON "memory_items" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "memory_items_project_id_source_source_ref_unique" ON "memory_items" USING btree ("project_id","source","source_ref") WHERE "memory_items"."source_ref" is not null;--> statement-breakpoint
CREATE INDEX "repo_file_drafts_user_id_idx" ON "repo_file_drafts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "repo_files_branch_id_dir_idx" ON "repo_files" USING btree ("branch_id","dir");--> statement-breakpoint
CREATE INDEX "repo_syncs_repository_id_created_at_idx" ON "repo_syncs" USING btree ("repository_id","created_at");--> statement-breakpoint
CREATE INDEX "repo_syncs_open_idx" ON "repo_syncs" USING btree ("status","created_at") WHERE "repo_syncs"."status" in ('queued', 'running');