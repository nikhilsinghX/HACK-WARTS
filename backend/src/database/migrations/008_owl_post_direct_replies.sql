-- Phase 2 Hardening Migration 008 (Forward-Only, Additive): Owl Post Direct Email Replies,
-- Delivery Mode Isolation, and Durable Inquiry Reply History
-- Preserves applied migrations 001-007, all existing inquiries, email jobs, and audit logs.
-- Do NOT apply automatically to hosted Supabase. Review and execute via: npm run db:migrate

-- 1. Persist immutable server-controlled delivery_mode on hackwarts.email_jobs.
-- Existing historical rows default to 'unknown' (never assumed approved for live dispatch).
-- Runtime role hackwarts_app has INSERT (for server job creation) and SELECT, with NO UPDATE grant on delivery_mode.
ALTER TABLE hackwarts.email_jobs
  ADD COLUMN IF NOT EXISTS delivery_mode TEXT NOT NULL DEFAULT 'unknown';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'hackwarts.email_jobs'::regclass
      AND conname = 'chk_email_jobs_delivery_mode'
  ) THEN
    ALTER TABLE hackwarts.email_jobs
      ADD CONSTRAINT chk_email_jobs_delivery_mode
      CHECK (delivery_mode IN ('mock', 'resend', 'unknown'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_email_jobs_mode_poll
  ON hackwarts.email_jobs (delivery_mode, status, next_attempt_at)
  WHERE status IN ('pending', 'failed');

-- 2. Extend hackwarts.email_jobs job_type CHECK constraint to permit 'inquiry_reply' alongside all existing Phase 3 types
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'hackwarts.email_jobs'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%job_type%'
  LOOP
    EXECUTE format('ALTER TABLE hackwarts.email_jobs DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$$;

ALTER TABLE hackwarts.email_jobs
  ADD CONSTRAINT chk_email_jobs_job_type CHECK (
    job_type IN (
      'registration_confirmation',
      'shortlisting_notification',
      'approval_notification',
      'participant_pass',
      'rejection_notification',
      'cancellation_notification',
      'withdrawal_confirmation',
      'inquiry_reply'
    )
  );

-- 2. Create durable per-reply correspondence history table linked to inquiries, admins, and email jobs
CREATE TABLE IF NOT EXISTS hackwarts.contact_message_replies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_message_id UUID NOT NULL REFERENCES hackwarts.contact_messages(id) ON DELETE CASCADE,
  admin_id UUID REFERENCES hackwarts.admin_profiles(id) ON DELETE SET NULL,
  email_job_id UUID REFERENCES hackwarts.email_jobs(id) ON DELETE SET NULL,
  reply_method TEXT NOT NULL CHECK (reply_method IN ('direct_email', 'external_confirmation')),
  subject TEXT CHECK (subject IS NULL OR (char_length(trim(subject)) BETWEEN 1 AND 180 AND subject !~ E'[\\r\\n\\x00]')),
  body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 4000),
  client_request_id TEXT CHECK (client_request_id IS NULL OR char_length(trim(client_request_id)) BETWEEN 1 AND 80),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_message_replies_msg_created
  ON hackwarts.contact_message_replies (contact_message_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_contact_message_replies_client_req
  ON hackwarts.contact_message_replies (contact_message_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_contact_message_replies_job_id
  ON hackwarts.contact_message_replies (email_job_id)
  WHERE email_job_id IS NOT NULL;

-- 3. Restrictive grants and explicit command-scoped RLS for restricted runtime role hackwarts_app
REVOKE ALL ON TABLE hackwarts.contact_message_replies FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE hackwarts.contact_message_replies FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE hackwarts.contact_message_replies FROM authenticated';
  END IF;
END
$$;

GRANT SELECT, INSERT ON TABLE hackwarts.contact_message_replies TO hackwarts_app;

ALTER TABLE hackwarts.contact_message_replies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_select_contact_replies ON hackwarts.contact_message_replies;
CREATE POLICY app_select_contact_replies
  ON hackwarts.contact_message_replies FOR SELECT TO hackwarts_app
  USING (true);

DROP POLICY IF EXISTS app_insert_contact_replies ON hackwarts.contact_message_replies;
CREATE POLICY app_insert_contact_replies
  ON hackwarts.contact_message_replies FOR INSERT TO hackwarts_app
  WITH CHECK (reply_method IN ('direct_email', 'external_confirmation'));
