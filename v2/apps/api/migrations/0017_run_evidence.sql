CREATE TABLE "run_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"content" text NOT NULL,
	"size" integer NOT NULL,
	"hash" text NOT NULL,
	"truncated" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run_events" ADD COLUMN "evidence_id" uuid;--> statement-breakpoint
ALTER TABLE "run_artifacts" ADD CONSTRAINT "run_artifacts_run_id_seq_run_events_fk" FOREIGN KEY ("run_id","seq") REFERENCES "public"."run_events"("run_id","seq") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "run_artifacts_run_id_seq_unique" ON "run_artifacts" USING btree ("run_id","seq");--> statement-breakpoint
CREATE INDEX "run_artifacts_expires_at_idx" ON "run_artifacts" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "run_events_run_id_evidence_id_unique" ON "run_events" USING btree ("run_id","evidence_id") WHERE "run_events"."evidence_id" is not null;