-- Phase 4, 5 & 6 Migration 005 (Security & Least-Privilege Hardened):
-- Organizer Auth Sessions, Admin Review Remarks, Scoped Column/Command Grants & Explicit RLS Policies.
-- Preserves migrations 001–003 untouched; designed to apply cleanly right after 004.
-- Review SQL carefully before applying to hosted Supabase (npm run db:migrate).

-- 1. Add review_remarks column on teams & request correlation column on audit_logs
ALTER TABLE hackwarts.teams
  ADD COLUMN IF NOT EXISTS review_remarks TEXT CHECK (review_remarks IS NULL OR char_length(review_remarks) <= 2000);

ALTER TABLE hackwarts.audit_logs
  ADD COLUMN IF NOT EXISTS request_id TEXT;

-- 2. Server-side revocable organizer session table (stores SHA-256 session token hashes only)
CREATE TABLE IF NOT EXISTS hackwarts.admin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES hackwarts.admin_profiles(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (char_length(token_hash) = 64),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin_expires
  ON hackwarts.admin_sessions (admin_id, expires_at DESC);

-- 3. Explicit privilege reset & least-privilege scoped grants (zero DELETE/TRUNCATE; earlier table-level UPDATE revoked)
REVOKE CREATE ON SCHEMA hackwarts FROM hackwarts_app;
REVOKE ALL ON ALL TABLES IN SCHEMA hackwarts FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA hackwarts FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA hackwarts FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA hackwarts FROM authenticated';
  END IF;
END
$$;
REVOKE ALL ON TABLE hackwarts.email_logs FROM hackwarts_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA hackwarts FROM hackwarts_app;

GRANT SELECT ON TABLE hackwarts.schema_migrations, hackwarts.event_settings, hackwarts.tracks TO hackwarts_app;

GRANT SELECT, INSERT ON TABLE
  hackwarts.teams,
  hackwarts.participants,
  hackwarts.consent_records,
  hackwarts.registration_idempotency,
  hackwarts.registration_status_history,
  hackwarts.email_jobs,
  hackwarts.contact_messages
TO hackwarts_app;

GRANT SELECT, INSERT, UPDATE (email, display_name, role, is_active, updated_at)
  ON TABLE hackwarts.admin_profiles TO hackwarts_app;

GRANT SELECT, INSERT, UPDATE (revoked_at)
  ON TABLE hackwarts.admin_sessions TO hackwarts_app;

GRANT SELECT, INSERT ON TABLE hackwarts.audit_logs TO hackwarts_app;

GRANT SELECT, INSERT, UPDATE (status, invalidated_at, invalidation_reason, updated_at)
  ON TABLE hackwarts.participant_passes TO hackwarts_app;

GRANT UPDATE (status, review_remarks, updated_at) ON TABLE hackwarts.teams TO hackwarts_app;
GRANT UPDATE (full_name, email, college, course, year_of_study, is_active, updated_at)
  ON TABLE hackwarts.participants TO hackwarts_app;
GRANT UPDATE (reg_open, min_team_size, max_team_size, reg_deadline_at, event_start_at, event_end_at, venue, updated_at)
  ON TABLE hackwarts.event_settings TO hackwarts_app;
GRANT UPDATE (is_active, name, description, updated_at) ON TABLE hackwarts.tracks TO hackwarts_app;
GRANT UPDATE (status) ON TABLE hackwarts.contact_messages TO hackwarts_app;
GRANT UPDATE (status, attempts, next_attempt_at, locked_at, locked_by, provider, provider_message_id, last_error, sent_at, delivered_at, updated_at)
  ON TABLE hackwarts.email_jobs TO hackwarts_app;

-- 4. Enable RLS & replace broad policies with command-specific explicit RLS policies
ALTER TABLE hackwarts.admin_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_rw_admin_profiles ON hackwarts.admin_profiles;
DROP POLICY IF EXISTS app_select_admin_profiles ON hackwarts.admin_profiles;
DROP POLICY IF EXISTS app_insert_admin_profiles ON hackwarts.admin_profiles;
DROP POLICY IF EXISTS app_update_admin_profiles ON hackwarts.admin_profiles;
CREATE POLICY app_select_admin_profiles
  ON hackwarts.admin_profiles FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_admin_profiles
  ON hackwarts.admin_profiles FOR INSERT TO hackwarts_app
  WITH CHECK (role IN ('super_admin', 'coordinator', 'reviewer'));
CREATE POLICY app_update_admin_profiles
  ON hackwarts.admin_profiles FOR UPDATE TO hackwarts_app
  USING (true) WITH CHECK (role IN ('super_admin', 'coordinator', 'reviewer'));

DROP POLICY IF EXISTS app_rw_admin_sessions ON hackwarts.admin_sessions;
DROP POLICY IF EXISTS app_select_admin_sessions ON hackwarts.admin_sessions;
DROP POLICY IF EXISTS app_insert_admin_sessions ON hackwarts.admin_sessions;
DROP POLICY IF EXISTS app_update_admin_sessions ON hackwarts.admin_sessions;
CREATE POLICY app_select_admin_sessions
  ON hackwarts.admin_sessions FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_admin_sessions
  ON hackwarts.admin_sessions FOR INSERT TO hackwarts_app
  WITH CHECK (revoked_at IS NULL AND expires_at > NOW());
CREATE POLICY app_update_admin_sessions
  ON hackwarts.admin_sessions FOR UPDATE TO hackwarts_app
  USING (revoked_at IS NULL) WITH CHECK (revoked_at IS NOT NULL);

DROP POLICY IF EXISTS app_rw_audit_logs ON hackwarts.audit_logs;
DROP POLICY IF EXISTS app_select_audit_logs ON hackwarts.audit_logs;
DROP POLICY IF EXISTS app_insert_audit_logs ON hackwarts.audit_logs;
CREATE POLICY app_select_audit_logs
  ON hackwarts.audit_logs FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_audit_logs
  ON hackwarts.audit_logs FOR INSERT TO hackwarts_app
  WITH CHECK (char_length(trim(action)) > 0);

DROP POLICY IF EXISTS app_rw_participant_passes ON hackwarts.participant_passes;
DROP POLICY IF EXISTS app_select_participant_passes ON hackwarts.participant_passes;
DROP POLICY IF EXISTS app_insert_participant_passes ON hackwarts.participant_passes;
DROP POLICY IF EXISTS app_update_participant_passes ON hackwarts.participant_passes;
CREATE POLICY app_select_participant_passes
  ON hackwarts.participant_passes FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_participant_passes
  ON hackwarts.participant_passes FOR INSERT TO hackwarts_app
  WITH CHECK (status = 'active');
CREATE POLICY app_update_participant_passes
  ON hackwarts.participant_passes FOR UPDATE TO hackwarts_app
  USING (true) WITH CHECK (status IN ('active', 'invalidated'));

DROP POLICY IF EXISTS app_update_teams ON hackwarts.teams;
CREATE POLICY app_update_teams
  ON hackwarts.teams FOR UPDATE TO hackwarts_app
  USING (true) WITH CHECK (team_size BETWEEN 3 AND 5);

DROP POLICY IF EXISTS app_update_participants ON hackwarts.participants;
CREATE POLICY app_update_participants
  ON hackwarts.participants FOR UPDATE TO hackwarts_app
  USING (true) WITH CHECK (member_position BETWEEN 1 AND 5);

DROP POLICY IF EXISTS app_update_event_settings ON hackwarts.event_settings;
CREATE POLICY app_update_event_settings
  ON hackwarts.event_settings FOR UPDATE TO hackwarts_app
  USING (id = 1) WITH CHECK (min_team_size >= 3 AND max_team_size <= 5 AND max_team_size >= min_team_size);

DROP POLICY IF EXISTS app_update_tracks ON hackwarts.tracks;
CREATE POLICY app_update_tracks
  ON hackwarts.tracks FOR UPDATE TO hackwarts_app
  USING (true) WITH CHECK (char_length(trim(name)) > 0);

DROP POLICY IF EXISTS app_update_contact ON hackwarts.contact_messages;
CREATE POLICY app_update_contact
  ON hackwarts.contact_messages FOR UPDATE TO hackwarts_app
  USING (true) WITH CHECK (status IN ('received', 'replied', 'archived'));

DROP POLICY IF EXISTS app_update_email_jobs ON hackwarts.email_jobs;
CREATE POLICY app_update_email_jobs
  ON hackwarts.email_jobs FOR UPDATE TO hackwarts_app
  USING (true)
  WITH CHECK (status IN ('pending', 'processing', 'sent', 'delivered', 'failed', 'dead_letter'));
