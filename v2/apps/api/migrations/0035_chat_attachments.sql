ALTER TABLE "chat_sessions" ADD COLUMN "mode" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_sessions" ADD COLUMN "attachments" jsonb DEFAULT '[]'::jsonb NOT NULL;