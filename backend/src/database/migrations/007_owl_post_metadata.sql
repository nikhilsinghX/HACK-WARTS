-- Phase 2 Hardening Migration 007 (Forward-Only, Additive): Owl Post Metadata & Attribution
-- Preserves all applied migrations 001-006, existing records, and existing RLS policies intact.
-- Do NOT invent historical timestamps: historical rows retain NULL for new optional metadata columns.
-- Apply manually after review via: npm run db:migrate

ALTER TABLE hackwarts.contact_messages
  ADD COLUMN IF NOT EXISTS reply_note TEXT,
  ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS replied_by UUID REFERENCES hackwarts.admin_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES hackwarts.admin_profiles(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'hackwarts.contact_messages'::regclass
      AND conname = 'chk_contact_messages_reply_note_len'
  ) THEN
    ALTER TABLE hackwarts.contact_messages
      ADD CONSTRAINT chk_contact_messages_reply_note_len
      CHECK (reply_note IS NULL OR char_length(trim(reply_note)) <= 1000);
  END IF;
END
$$;

-- Extend narrow column-level UPDATE privileges for restricted runtime role hackwarts_app
-- while keeping sender identity, message content, and original created_at immutable.
GRANT UPDATE (status, reply_note, replied_at, replied_by, archived_at, archived_by)
  ON TABLE hackwarts.contact_messages
  TO hackwarts_app;

-- Indexes to keep Owl Post filtering, ordering, and count aggregation fast
CREATE INDEX IF NOT EXISTS idx_contact_messages_created_at
  ON hackwarts.contact_messages (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_contact_messages_status_created_at
  ON hackwarts.contact_messages (status, created_at DESC);
