-- Phase 3 Migration 004 (Security & Integrity Hardened):
-- Registration Engine, Lifecycle Statuses, Active Email Uniqueness, Pass Integrity,
-- Idempotency, Persistent Jobs & Least-Privilege Scoped RLS Policies.
-- Applied migrations 001–003 remain completely untouched.
-- Review SQL carefully before applying to hosted Supabase (npm run db:migrate).

-- 1. Update event_settings for policy version 1.0, configurable 180-day retention, and strict 3-5 team limit
ALTER TABLE hackwarts.event_settings
  ADD COLUMN IF NOT EXISTS consent_policy_version TEXT NOT NULL DEFAULT '1.0',
  ADD COLUMN IF NOT EXISTS retention_days_after_event INTEGER NOT NULL DEFAULT 180;

UPDATE hackwarts.event_settings
SET consent_policy_version = '1.0'
WHERE id = 1 AND consent_policy_version IS DISTINCT FROM '1.0';

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'hackwarts.event_settings'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) LIKE '%min_team_size%' OR pg_get_constraintdef(oid) LIKE '%max_team_size%')
  LOOP
    EXECUTE format('ALTER TABLE hackwarts.event_settings DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$$;

ALTER TABLE hackwarts.event_settings
  ADD CONSTRAINT chk_event_settings_team_size_range CHECK (min_team_size >= 3 AND max_team_size <= 5 AND max_team_size >= min_team_size),
  ADD CONSTRAINT chk_event_settings_retention_days CHECK (retention_days_after_event >= 0);

-- 2. Update teams reference_code format (HW27-XXXXXXXX) and full approved lifecycle statuses
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'hackwarts.teams'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) LIKE '%reference_code%' OR pg_get_constraintdef(oid) LIKE '%status%')
  LOOP
    EXECUTE format('ALTER TABLE hackwarts.teams DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$$;

ALTER TABLE hackwarts.teams
  ADD CONSTRAINT chk_teams_reference_code_format CHECK (reference_code ~ '^HW27-[A-Z0-9]{8}$'),
  ADD CONSTRAINT chk_teams_status_lifecycle CHECK (
    status IN ('submitted', 'shortlisted', 'approved', 'rejected', 'cancelled', 'checked_in', 'withdrawn')
  );

DROP INDEX IF EXISTS hackwarts.uq_teams_active_name_lower;
CREATE UNIQUE INDEX IF NOT EXISTS uq_teams_active_name_lower
  ON hackwarts.teams (LOWER(team_name))
  WHERE status IN ('submitted', 'shortlisted', 'approved', 'checked_in');

CREATE OR REPLACE FUNCTION hackwarts.enforce_team_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = hackwarts, pg_catalog
AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF (
    (OLD.status = 'submitted' AND NEW.status IN ('shortlisted', 'rejected', 'cancelled', 'withdrawn'))
    OR (OLD.status = 'shortlisted' AND NEW.status IN ('approved', 'rejected', 'cancelled', 'withdrawn'))
    OR (OLD.status = 'approved' AND NEW.status IN ('checked_in', 'cancelled', 'withdrawn'))
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Invalid registration status transition from % to %', OLD.status, NEW.status
    USING ERRCODE = 'check_violation';
END;
$$;

DROP TRIGGER IF EXISTS trg_teams_enforce_status_transition ON hackwarts.teams;
CREATE TRIGGER trg_teams_enforce_status_transition
  BEFORE UPDATE OF status ON hackwarts.teams
  FOR EACH ROW
  EXECUTE FUNCTION hackwarts.enforce_team_status_transition();

-- 3. Active-team participant email normalization & tamper-proof invariant triggers
ALTER TABLE hackwarts.participants
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

UPDATE hackwarts.participants p
SET email = LOWER(trim(p.email)),
    is_active = t.status IN ('submitted', 'shortlisted', 'approved', 'checked_in')
FROM hackwarts.teams t
WHERE t.id = p.team_id;

ALTER TABLE hackwarts.participants
  DROP CONSTRAINT IF EXISTS chk_participants_email_normalized;
ALTER TABLE hackwarts.participants
  ADD CONSTRAINT chk_participants_email_normalized CHECK (email = LOWER(trim(email)));

ALTER TABLE hackwarts.participants
  DROP CONSTRAINT IF EXISTS uq_participants_id_team;
ALTER TABLE hackwarts.participants
  ADD CONSTRAINT uq_participants_id_team UNIQUE (id, team_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_participants_active_email_lower
  ON hackwarts.participants (LOWER(email))
  WHERE is_active = true;

CREATE OR REPLACE FUNCTION hackwarts.sync_participant_email_and_active()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = hackwarts, pg_catalog
AS $$
DECLARE
  parent_status TEXT;
BEGIN
  NEW.email := LOWER(trim(NEW.email));
  SELECT status INTO parent_status
  FROM hackwarts.teams
  WHERE id = NEW.team_id
  FOR SHARE;

  IF parent_status IS NULL THEN
    RAISE EXCEPTION 'Parent team % does not exist', NEW.team_id;
  END IF;

  -- Unconditionally derive is_active from parent team status so direct updates to is_active cannot bypass uniqueness
  NEW.is_active := (parent_status IN ('submitted', 'shortlisted', 'approved', 'checked_in'));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_participants_sync_active ON hackwarts.participants;
CREATE TRIGGER trg_participants_sync_active
  BEFORE INSERT OR UPDATE ON hackwarts.participants
  FOR EACH ROW
  EXECUTE FUNCTION hackwarts.sync_participant_email_and_active();

CREATE OR REPLACE FUNCTION hackwarts.cascade_team_status_to_participants()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = hackwarts, pg_catalog
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE hackwarts.participants
    SET is_active = (NEW.status IN ('submitted', 'shortlisted', 'approved', 'checked_in')),
        updated_at = NOW()
    WHERE team_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_teams_cascade_active ON hackwarts.teams;
CREATE TRIGGER trg_teams_cascade_active
  AFTER UPDATE OF status ON hackwarts.teams
  FOR EACH ROW
  EXECUTE FUNCTION hackwarts.cascade_team_status_to_participants();

-- 4. Update consent_records policy_version default to '1.0'
ALTER TABLE hackwarts.consent_records
  ALTER COLUMN policy_version SET DEFAULT '1.0';

-- 5. Idempotency table storing client_token + request fingerprint + resulting registration reference
CREATE TABLE IF NOT EXISTS hackwarts.registration_idempotency (
  client_token TEXT PRIMARY KEY CHECK (char_length(trim(client_token)) BETWEEN 8 AND 128),
  request_fingerprint TEXT NOT NULL CHECK (char_length(request_fingerprint) = 64),
  team_id UUID NOT NULL REFERENCES hackwarts.teams(id) ON DELETE CASCADE,
  reference_code TEXT NOT NULL CHECK (reference_code ~ '^HW27-[A-Z0-9]{8}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Immutable registration status history & audit log append-only guard
CREATE TABLE IF NOT EXISTS hackwarts.registration_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES hackwarts.teams(id) ON DELETE CASCADE,
  from_status TEXT CHECK (
    from_status IS NULL
    OR from_status IN ('submitted', 'shortlisted', 'approved', 'rejected', 'cancelled', 'checked_in', 'withdrawn')
  ),
  to_status TEXT NOT NULL CHECK (
    to_status IN ('submitted', 'shortlisted', 'approved', 'rejected', 'cancelled', 'checked_in', 'withdrawn')
  ),
  changed_by_admin_id UUID REFERENCES hackwarts.admin_profiles(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reg_status_history_team_created
  ON hackwarts.registration_status_history (team_id, created_at DESC);

CREATE OR REPLACE FUNCTION hackwarts.prevent_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = hackwarts, pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only and cannot be modified or deleted', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_status_history_immutable ON hackwarts.registration_status_history;
CREATE TRIGGER trg_status_history_immutable
  BEFORE UPDATE OR DELETE ON hackwarts.registration_status_history
  FOR EACH ROW
  EXECUTE FUNCTION hackwarts.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON hackwarts.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON hackwarts.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION hackwarts.prevent_append_only_mutation();

-- 7. Official personalized participant passes (composite FK + DB trigger guarantees team ownership & approval)
CREATE TABLE IF NOT EXISTS hackwarts.participant_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pass_code TEXT NOT NULL UNIQUE CHECK (pass_code ~ '^HWP27-[A-Z0-9]{8,12}$'),
  team_id UUID NOT NULL,
  participant_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invalidated')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  invalidated_at TIMESTAMPTZ,
  invalidation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_participant_passes_participant UNIQUE (participant_id),
  CONSTRAINT fk_participant_passes_participant_team FOREIGN KEY (participant_id, team_id)
    REFERENCES hackwarts.participants (id, team_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_participant_passes_team_status
  ON hackwarts.participant_passes (team_id, status);

CREATE OR REPLACE FUNCTION hackwarts.enforce_pass_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = hackwarts, pg_catalog
AS $$
DECLARE
  parent_status TEXT;
BEGIN
  SELECT status INTO parent_status
  FROM hackwarts.teams
  WHERE id = NEW.team_id
  FOR SHARE;

  IF NEW.status = 'active' AND COALESCE(parent_status, '') NOT IN ('approved', 'checked_in') THEN
    RAISE EXCEPTION 'Active participant passes can only exist for approved teams (team status: %)', COALESCE(parent_status, 'missing');
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_participant_passes_invariant ON hackwarts.participant_passes;
CREATE TRIGGER trg_participant_passes_invariant
  BEFORE INSERT OR UPDATE ON hackwarts.participant_passes
  FOR EACH ROW
  EXECUTE FUNCTION hackwarts.enforce_pass_invariants();

CREATE OR REPLACE FUNCTION hackwarts.invalidate_passes_on_team_termination()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = hackwarts, pg_catalog
AS $$
BEGIN
  IF NEW.status IN ('cancelled', 'withdrawn', 'rejected') AND NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE hackwarts.participant_passes
    SET status = 'invalidated',
        invalidated_at = COALESCE(invalidated_at, NOW()),
        invalidation_reason = COALESCE(invalidation_reason, format('Team status changed to %s', NEW.status)),
        updated_at = NOW()
    WHERE team_id = NEW.id AND status = 'active';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_teams_invalidate_passes ON hackwarts.teams;
CREATE TRIGGER trg_teams_invalidate_passes
  AFTER UPDATE OF status ON hackwarts.teams
  FOR EACH ROW
  EXECUTE FUNCTION hackwarts.invalidate_passes_on_team_termination();

-- 8. Persistent transactional email queue
CREATE TABLE IF NOT EXISTS hackwarts.email_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE CHECK (char_length(trim(idempotency_key)) > 0),
  team_id UUID REFERENCES hackwarts.teams(id) ON DELETE SET NULL,
  participant_id UUID REFERENCES hackwarts.participants(id) ON DELETE SET NULL,
  job_type TEXT NOT NULL CHECK (
    job_type IN (
      'registration_confirmation',
      'shortlisting_notification',
      'approval_notification',
      'participant_pass',
      'rejection_notification',
      'cancellation_notification',
      'withdrawal_confirmation'
    )
  ),
  recipient_email TEXT NOT NULL CHECK (
    char_length(trim(recipient_email)) BETWEEN 5 AND 254
    AND position('@' IN recipient_email) > 1
  ),
  recipient_name TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'processing', 'sent', 'delivered', 'failed', 'dead_letter')
  ),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts SMALLINT NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  locked_by TEXT,
  provider TEXT NOT NULL DEFAULT 'mock' CHECK (provider IN ('mock', 'resend')),
  provider_message_id TEXT,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_jobs_poll
  ON hackwarts.email_jobs (status, next_attempt_at)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_email_jobs_team_type
  ON hackwarts.email_jobs (team_id, job_type);

-- 9. Phase 3 least-privilege grants & command-specific RLS policies (PUBLIC/anon/authenticated revoked)
REVOKE ALL ON ALL TABLES IN SCHEMA hackwarts FROM PUBLIC;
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

REVOKE CREATE ON SCHEMA hackwarts FROM hackwarts_app;
GRANT SELECT ON TABLE hackwarts.event_settings, hackwarts.tracks TO hackwarts_app;
GRANT SELECT, INSERT ON TABLE
  hackwarts.teams,
  hackwarts.participants,
  hackwarts.consent_records,
  hackwarts.registration_idempotency,
  hackwarts.registration_status_history,
  hackwarts.email_jobs,
  hackwarts.contact_messages
TO hackwarts_app;

ALTER TABLE hackwarts.registration_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.registration_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.participant_passes ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.email_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_read_event_settings ON hackwarts.event_settings;
CREATE POLICY app_read_event_settings
  ON hackwarts.event_settings FOR SELECT TO hackwarts_app USING (id = 1);

DROP POLICY IF EXISTS app_read_tracks ON hackwarts.tracks;
CREATE POLICY app_read_tracks
  ON hackwarts.tracks FOR SELECT TO hackwarts_app USING (true);

DROP POLICY IF EXISTS app_rw_teams ON hackwarts.teams;
DROP POLICY IF EXISTS app_select_teams ON hackwarts.teams;
DROP POLICY IF EXISTS app_insert_teams ON hackwarts.teams;
CREATE POLICY app_select_teams
  ON hackwarts.teams FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_teams
  ON hackwarts.teams FOR INSERT TO hackwarts_app
  WITH CHECK (status = 'submitted' AND team_size BETWEEN 3 AND 5);

DROP POLICY IF EXISTS app_rw_participants ON hackwarts.participants;
DROP POLICY IF EXISTS app_select_participants ON hackwarts.participants;
DROP POLICY IF EXISTS app_insert_participants ON hackwarts.participants;
CREATE POLICY app_select_participants
  ON hackwarts.participants FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_participants
  ON hackwarts.participants FOR INSERT TO hackwarts_app
  WITH CHECK (is_leader = (member_position = 1) AND member_position BETWEEN 1 AND 5);

DROP POLICY IF EXISTS app_rw_consent ON hackwarts.consent_records;
DROP POLICY IF EXISTS app_select_consent ON hackwarts.consent_records;
DROP POLICY IF EXISTS app_insert_consent ON hackwarts.consent_records;
CREATE POLICY app_select_consent
  ON hackwarts.consent_records FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_consent
  ON hackwarts.consent_records FOR INSERT TO hackwarts_app
  WITH CHECK (accepted = true);

DROP POLICY IF EXISTS app_rw_idempotency ON hackwarts.registration_idempotency;
DROP POLICY IF EXISTS app_select_idempotency ON hackwarts.registration_idempotency;
DROP POLICY IF EXISTS app_insert_idempotency ON hackwarts.registration_idempotency;
CREATE POLICY app_select_idempotency
  ON hackwarts.registration_idempotency FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_idempotency
  ON hackwarts.registration_idempotency FOR INSERT TO hackwarts_app
  WITH CHECK (char_length(request_fingerprint) = 64);

DROP POLICY IF EXISTS app_rw_status_history ON hackwarts.registration_status_history;
DROP POLICY IF EXISTS app_select_status_history ON hackwarts.registration_status_history;
DROP POLICY IF EXISTS app_insert_status_history ON hackwarts.registration_status_history;
CREATE POLICY app_select_status_history
  ON hackwarts.registration_status_history FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_status_history
  ON hackwarts.registration_status_history FOR INSERT TO hackwarts_app
  WITH CHECK (char_length(to_status) > 0);

DROP POLICY IF EXISTS app_rw_email_jobs ON hackwarts.email_jobs;
DROP POLICY IF EXISTS app_select_email_jobs ON hackwarts.email_jobs;
DROP POLICY IF EXISTS app_insert_email_jobs ON hackwarts.email_jobs;
CREATE POLICY app_select_email_jobs
  ON hackwarts.email_jobs FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_email_jobs
  ON hackwarts.email_jobs FOR INSERT TO hackwarts_app
  WITH CHECK (status = 'pending');

DROP POLICY IF EXISTS app_rw_contact ON hackwarts.contact_messages;
DROP POLICY IF EXISTS app_select_contact ON hackwarts.contact_messages;
DROP POLICY IF EXISTS app_insert_contact ON hackwarts.contact_messages;
CREATE POLICY app_select_contact
  ON hackwarts.contact_messages FOR SELECT TO hackwarts_app USING (true);
CREATE POLICY app_insert_contact
  ON hackwarts.contact_messages FOR INSERT TO hackwarts_app
  WITH CHECK (status = 'received');
