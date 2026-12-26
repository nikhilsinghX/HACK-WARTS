-- Phase 2 Migration 001: Core Hackwarts Application Schema & Tables
-- Uses dedicated "hackwarts" schema; no destructive statements; idempotent where safe.

CREATE SCHEMA IF NOT EXISTS hackwarts;

CREATE TABLE IF NOT EXISTS hackwarts.schema_migrations (
  version TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hackwarts.event_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  event_name TEXT NOT NULL CHECK (char_length(trim(event_name)) > 0),
  tagline TEXT NOT NULL CHECK (char_length(trim(tagline)) > 0),
  organizer TEXT NOT NULL CHECK (char_length(trim(organizer)) > 0),
  venue TEXT NOT NULL CHECK (char_length(trim(venue)) > 0),
  reg_open BOOLEAN NOT NULL DEFAULT true,
  min_team_size SMALLINT NOT NULL DEFAULT 3 CHECK (min_team_size >= 1),
  max_team_size SMALLINT NOT NULL DEFAULT 5 CHECK (max_team_size >= min_team_size),
  core_theme TEXT NOT NULL CHECK (char_length(trim(core_theme)) > 0),
  preferred_domain TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  event_start_at TIMESTAMPTZ,
  event_end_at TIMESTAMPTZ,
  reg_deadline_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hackwarts.tracks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  name TEXT NOT NULL UNIQUE CHECK (char_length(trim(name)) > 0),
  house TEXT NOT NULL CHECK (char_length(trim(house)) > 0),
  description TEXT NOT NULL CHECK (char_length(trim(description)) > 0),
  display_order SMALLINT NOT NULL CHECK (display_order >= 1),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hackwarts.teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code TEXT NOT NULL UNIQUE CHECK (reference_code ~ '^HW-[A-Z0-9]{4,12}$'),
  client_token TEXT NOT NULL UNIQUE CHECK (char_length(trim(client_token)) BETWEEN 8 AND 128),
  team_name TEXT NOT NULL CHECK (char_length(trim(team_name)) BETWEEN 2 AND 100),
  track_id UUID NOT NULL REFERENCES hackwarts.tracks(id) ON DELETE RESTRICT,
  team_size SMALLINT NOT NULL CHECK (team_size BETWEEN 3 AND 5),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (
    status IN ('submitted', 'shortlisted', 'rejected', 'checked_in', 'withdrawn')
  ),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teams_active_name_lower
  ON hackwarts.teams (LOWER(team_name))
  WHERE status <> 'withdrawn';

CREATE INDEX IF NOT EXISTS idx_teams_track_status
  ON hackwarts.teams (track_id, status);

CREATE INDEX IF NOT EXISTS idx_teams_submitted_at
  ON hackwarts.teams (submitted_at DESC);

CREATE TABLE IF NOT EXISTS hackwarts.participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES hackwarts.teams(id) ON DELETE CASCADE,
  member_position SMALLINT NOT NULL CHECK (member_position BETWEEN 1 AND 5),
  is_leader BOOLEAN NOT NULL DEFAULT false,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 2 AND 120),
  email TEXT NOT NULL CHECK (
    char_length(trim(email)) BETWEEN 5 AND 254
    AND position('@' IN email) > 1
  ),
  college TEXT CHECK (college IS NULL OR char_length(trim(college)) BETWEEN 2 AND 180),
  course TEXT CHECK (course IS NULL OR char_length(trim(course)) BETWEEN 2 AND 120),
  year_of_study TEXT CHECK (
    year_of_study IS NULL
    OR year_of_study IN ('1st Year', '2nd Year', '3rd Year', '4th Year', 'Postgraduate')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_participants_team_position UNIQUE (team_id, member_position),
  CONSTRAINT chk_leader_required_fields CHECK (
    (
      is_leader = true
      AND member_position = 1
      AND college IS NOT NULL
      AND course IS NOT NULL
      AND year_of_study IS NOT NULL
    )
    OR (
      is_leader = false
      AND member_position >= 2
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_participants_one_leader_per_team
  ON hackwarts.participants (team_id)
  WHERE is_leader = true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_participants_team_email_lower
  ON hackwarts.participants (team_id, LOWER(email));

CREATE INDEX IF NOT EXISTS idx_participants_email_lower
  ON hackwarts.participants (LOWER(email));

CREATE TABLE IF NOT EXISTS hackwarts.consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES hackwarts.teams(id) ON DELETE CASCADE,
  consent_type TEXT NOT NULL DEFAULT 'registration_rules_and_privacy' CHECK (
    consent_type IN ('registration_rules_and_privacy')
  ),
  policy_version TEXT NOT NULL DEFAULT '2026-12-v1' CHECK (char_length(trim(policy_version)) > 0),
  accepted BOOLEAN NOT NULL CHECK (accepted = true),
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_consent_team_type_version UNIQUE (team_id, consent_type, policy_version)
);

CREATE TABLE IF NOT EXISTS hackwarts.admin_profiles (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (
    char_length(trim(email)) BETWEEN 5 AND 254
    AND position('@' IN email) > 1
  ),
  display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 2 AND 120),
  role TEXT NOT NULL DEFAULT 'reviewer' CHECK (role IN ('super_admin', 'coordinator', 'reviewer')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hackwarts.contact_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_name TEXT NOT NULL CHECK (char_length(trim(sender_name)) BETWEEN 2 AND 120),
  sender_email TEXT NOT NULL CHECK (
    char_length(trim(sender_email)) BETWEEN 5 AND 254
    AND position('@' IN sender_email) > 1
  ),
  topic TEXT NOT NULL CHECK (
    topic IN ('Sponsorship Inquiry', 'Participant Question', 'Mentor / Judge Interest', 'General Inquiry')
  ),
  message_body TEXT NOT NULL CHECK (char_length(trim(message_body)) BETWEEN 5 AND 4000),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'replied', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hackwarts.email_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID REFERENCES hackwarts.teams(id) ON DELETE SET NULL,
  template_key TEXT NOT NULL CHECK (char_length(trim(template_key)) > 0),
  recipient_email TEXT NOT NULL CHECK (
    char_length(trim(recipient_email)) BETWEEN 5 AND 254
    AND position('@' IN recipient_email) > 1
  ),
  provider TEXT NOT NULL DEFAULT 'resend' CHECK (provider IN ('resend')),
  provider_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'sent', 'delivered', 'bounced', 'failed')
  ),
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_logs_team_status
  ON hackwarts.email_logs (team_id, status);

CREATE TABLE IF NOT EXISTS hackwarts.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_admin_id UUID REFERENCES hackwarts.admin_profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (char_length(trim(action)) > 0),
  target_type TEXT NOT NULL CHECK (char_length(trim(target_type)) > 0),
  target_id TEXT NOT NULL CHECK (char_length(trim(target_id)) > 0),
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_target_created
  ON hackwarts.audit_logs (target_type, target_id, created_at DESC);
