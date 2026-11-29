CREATE TABLE "mirror_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "mirror_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"event" text NOT NULL,
	"count" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mirror_outbox" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "mirror_outbox_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"person_id" uuid NOT NULL,
	"device_id" uuid,
	"protocol" text,
	"payload" text,
	"payload_bytes" integer DEFAULT 0 NOT NULL,
	"received_at" timestamp with time zone,
	"production_log_id" bigint,
	"answer_sha256" text,
	"range_from" timestamp with time zone,
	"range_to" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"refusals" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" text,
	"delivered_at" timestamp with time zone,
	"set_aside_at" timestamp with time zone,
	"peer_outcome" text,
	"peer_answer_sha256" text,
	CONSTRAINT "mirror_outbox_kind_check" CHECK ("mirror_outbox"."kind" IN ('ingest', 'delete_range', 'delete_device', 'erase_person'))
);
--> statement-breakpoint
CREATE TABLE "mirror_state" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"failed_writes" bigint DEFAULT 0 NOT NULL,
	"failed_since" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	CONSTRAINT "mirror_state_single_row" CHECK ("mirror_state"."id" = 1)
);
--> statement-breakpoint
CREATE INDEX "mirror_outbox_pending_idx" ON "mirror_outbox" USING btree ("seq") WHERE "mirror_outbox"."delivered_at" IS NULL AND "mirror_outbox"."set_aside_at" IS NULL;
--> statement-breakpoint
INSERT INTO "mirror_state" ("id") VALUES (1);