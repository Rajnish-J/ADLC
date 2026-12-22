CREATE TYPE "public"."git_connection_kind" AS ENUM('app_installation', 'pat');--> statement-breakpoint
CREATE TYPE "public"."github_account_type" AS ENUM('user', 'organization');--> statement-breakpoint
CREATE TYPE "public"."github_repository_selection" AS ENUM('all', 'selected');--> statement-breakpoint
CREATE TABLE "github_user_tokens" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"github_account_id" text NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"refresh_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_user_tokens_refresh_token_encrypted" CHECK ("github_user_tokens"."refresh_token_enc" like 'v1:%')
);
--> statement-breakpoint
DROP INDEX "git_connections_org_id_provider_owner_idx";--> statement-breakpoint
ALTER TABLE "git_connections" ALTER COLUMN "owner" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "git_connections" ALTER COLUMN "credential_enc" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "git_connections" ALTER COLUMN "credential_hint" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "git_connections" ADD COLUMN "kind" "git_connection_kind" NOT NULL;--> statement-breakpoint
ALTER TABLE "git_connections" ADD COLUMN "account_type" "github_account_type";--> statement-breakpoint
ALTER TABLE "git_connections" ADD COLUMN "installation_id" bigint;--> statement-breakpoint
ALTER TABLE "git_connections" ADD COLUMN "repository_selection" "github_repository_selection";--> statement-breakpoint
ALTER TABLE "git_connections" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "git_connections" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_user_tokens" ADD CONSTRAINT "github_user_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "git_connections_org_id_installation_id_unique" ON "git_connections" USING btree ("org_id","installation_id") WHERE "git_connections"."installation_id" is not null;--> statement-breakpoint
CREATE INDEX "git_connections_org_id_provider_owner_idx" ON "git_connections" USING btree ("org_id","provider",lower("owner"));--> statement-breakpoint
ALTER TABLE "git_connections" ADD CONSTRAINT "git_connections_installation_fields" CHECK ("git_connections"."kind" <> 'app_installation' or ("git_connections"."installation_id" is not null and "git_connections"."account_type" is not null
        and "git_connections"."repository_selection" is not null and "git_connections"."credential_enc" is null and "git_connections"."credential_hint" is null
        and "git_connections"."expires_at" is null));--> statement-breakpoint
ALTER TABLE "git_connections" ADD CONSTRAINT "git_connections_pat_fields" CHECK ("git_connections"."kind" <> 'pat' or ("git_connections"."credential_enc" is not null and "git_connections"."credential_hint" is not null
        and "git_connections"."installation_id" is null and "git_connections"."repository_selection" is null));--> statement-breakpoint
ALTER TABLE "git_connections" ADD CONSTRAINT "git_connections_installation_id_positive" CHECK ("git_connections"."installation_id" > 0);