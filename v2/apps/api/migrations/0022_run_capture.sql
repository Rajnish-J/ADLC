ALTER TABLE "run_changes" ADD COLUMN "files_truncated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "run_changes" ADD COLUMN "patch_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "run_changes_patch_expires_at_idx" ON "run_changes" USING btree ("patch_expires_at") WHERE "run_changes"."patch" is not null;