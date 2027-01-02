CREATE TYPE "public"."github_access_kind" AS ENUM('app', 'pat');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'github.token_saved' BEFORE 'run.waiting';--> statement-breakpoint
ALTER TABLE "github_user_tokens" ALTER COLUMN "refresh_token_enc" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "github_user_tokens" ALTER COLUMN "refresh_expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "github_user_tokens" ADD COLUMN "kind" "github_access_kind" DEFAULT 'app' NOT NULL;--> statement-breakpoint
ALTER TABLE "github_user_tokens" ADD COLUMN "login" text;--> statement-breakpoint
ALTER TABLE "github_user_tokens" ADD COLUMN "token_enc" text;--> statement-breakpoint
ALTER TABLE "github_user_tokens" ADD COLUMN "token_hint" text;--> statement-breakpoint
ALTER TABLE "github_user_tokens" ADD COLUMN "token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_user_tokens" ADD CONSTRAINT "github_user_tokens_token_encrypted" CHECK ("github_user_tokens"."token_enc" like 'v2:%');--> statement-breakpoint
ALTER TABLE "github_user_tokens" ADD CONSTRAINT "github_user_tokens_kind_fields" CHECK (case "github_user_tokens"."kind"
        when 'app' then "github_user_tokens"."refresh_token_enc" is not null and "github_user_tokens"."refresh_expires_at" is not null and "github_user_tokens"."token_enc" is null
        else "github_user_tokens"."token_enc" is not null and "github_user_tokens"."token_hint" is not null and "github_user_tokens"."login" is not null and "github_user_tokens"."refresh_token_enc" is null
      end);