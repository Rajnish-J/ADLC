CREATE TYPE "public"."access_token_kind" AS ENUM('token', 'computer');--> statement-breakpoint
CREATE TABLE "computer_sign_in_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "personal_access_tokens" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "personal_access_tokens" ADD COLUMN "kind" "access_token_kind" DEFAULT 'token' NOT NULL;--> statement-breakpoint
ALTER TABLE "computer_sign_in_codes" ADD CONSTRAINT "computer_sign_in_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "computer_sign_in_codes_user_id_idx" ON "computer_sign_in_codes" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "personal_access_tokens" ADD CONSTRAINT "personal_access_tokens_expires" CHECK ("personal_access_tokens"."expires_at" is not null or "personal_access_tokens"."kind" = 'computer');