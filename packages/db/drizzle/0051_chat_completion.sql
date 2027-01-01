-- Chat completion (docs/MESSAGES.md): image attachments, unread channels and
-- message search. Reactions and attachments had tables since the first
-- migration but no feature behind them.
--
-- Expand-only and idempotent, so an app rollback is safe — the previous
-- image reads none of the new columns or tables:
--   - attachments."channel_id": where the image was uploaded to. It can only
--     be posted there, and an image not posted yet is found through it.
--     "position" is its place in the message.
--   - "attachment_blobs": the bytes, apart from the row that describes them,
--     so a message list can never pull an image along. In Postgres because
--     that is what `lfctl backup` covers (avatars live here too).
--   - "channel_read_states": up to when a member has read a channel.
--   - memberships."unread_since": the baseline for a channel a member has
--     never opened. Its default gives every existing membership the moment of
--     this upgrade — nobody wakes up to years of "unread" — and every later
--     one the moment of joining.
--   - the `add_reactions` backfill and two indexes, explained below.
--
-- ORDER MATTERS. The whole file is one transaction, and `lfctl update` runs it
-- while the previous version still serves: a lock, once taken, is held to the
-- end. The two indexes on "messages" are the slow part on a large history, so
-- they come first — meanwhile nobody can post, but everything else works. The
-- statements that stop readers too (ALTER TABLE, above all on "memberships",
-- which every request reads) come last and take milliseconds.
-- Pinned messages of a channel, without reading its whole history.
CREATE INDEX IF NOT EXISTS "idx_messages_pinned" ON "messages" USING btree ("channel_id", "created_at") WHERE metadata ? '$pinnedAt';--> statement-breakpoint
-- Search matches a substring, which needs a trigram index to be fast.
-- pg_trgm is a trusted extension, but the database user may not be allowed
-- to create one (or the server may not ship it): then there is no index,
-- search still works by reading the messages, and this migration still
-- succeeds. The expression must stay the one in queries/messageSearch.ts;
-- it folds the four Turkish i's together, so "istanbul" finds "İSTANBUL".
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS "idx_messages_content_search" ON "messages"
    USING gin (lower(translate("content", 'İIı', 'iii')) gin_trgm_ops) WHERE deleted_at IS NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'message search runs without a trigram index: %', SQLERRM;
END $$;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "position" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attachments_channel_id_channels_id_fk') THEN
    ALTER TABLE "attachments" ADD CONSTRAINT "attachments_channel_id_channels_id_fk"
      FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
-- What one member stores (the upload quota), and the uploads nobody posted
-- (removed after 24 hours).
CREATE INDEX IF NOT EXISTS "idx_attachments_uploader" ON "attachments" USING btree ("uploaded_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_attachments_unposted" ON "attachments" USING btree ("created_at") WHERE message_id IS NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "attachment_blobs" (
  "attachment_id" uuid PRIMARY KEY NOT NULL,
  "bytes" "bytea" NOT NULL,
  CONSTRAINT "attachment_blobs_attachment_id_attachments_id_fk"
    FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE cascade ON UPDATE no action
);--> statement-breakpoint
-- Images are compressed already: store them as they are instead of letting
-- Postgres try again on every write.
ALTER TABLE "attachment_blobs" ALTER COLUMN "bytes" SET STORAGE EXTERNAL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "channel_read_states" (
  "user_id" uuid NOT NULL,
  "channel_id" uuid NOT NULL,
  "last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "channel_read_states_user_id_channel_id_pk" PRIMARY KEY ("user_id", "channel_id"),
  CONSTRAINT "channel_read_states_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "channel_read_states_channel_id_channels_id_fk"
    FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE cascade ON UPDATE no action
);--> statement-breakpoint
-- `add_reactions` was in the @everyone defaults but never in the role editor
-- (there was nothing to switch), so a role without it is not a decision
-- anybody made. Every role that may send messages may now react; a role that
-- may not send — a locked-down @everyone, a read-only role — stays as it is.
UPDATE "roles" SET "permissions" = "permissions" || '["add_reactions"]'::jsonb
  WHERE jsonb_typeof("permissions") = 'array'
    AND "permissions" @> '["send_messages"]'::jsonb
    AND NOT ("permissions" @> '["add_reactions"]'::jsonb);--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN IF NOT EXISTS "unread_since" timestamp with time zone DEFAULT now() NOT NULL;
