-- Phase 2 Migration 003: Restricted Runtime Role, Minimal Grants & Row Level Security
-- Never embeds role passwords in SQL; set password manually via Supabase SQL Editor after review.
-- Preserves all Supabase-managed schemas (auth, storage, public, etc.).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hackwarts_app') THEN
    CREATE ROLE hackwarts_app
      NOLOGIN
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT
      NOREPLICATION
      NOBYPASSRLS;
  END IF;
END
$$;

-- Revoke broad defaults inside the dedicated hackwarts schema only
REVOKE ALL ON SCHEMA hackwarts FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA hackwarts FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA hackwarts FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA hackwarts FROM anon';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA hackwarts FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA hackwarts FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA hackwarts FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA hackwarts FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA hackwarts FROM authenticated';
  END IF;
END
$$;

-- Phase 2 minimal runtime privileges: schema USAGE + migration version read only for /api/ready
GRANT USAGE ON SCHEMA hackwarts TO hackwarts_app;
REVOKE ALL ON ALL TABLES IN SCHEMA hackwarts FROM hackwarts_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA hackwarts FROM hackwarts_app;
GRANT SELECT ON TABLE hackwarts.schema_migrations TO hackwarts_app;

-- Enable Row Level Security across every application table
ALTER TABLE hackwarts.schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.event_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.admin_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.contact_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.email_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.audit_logs ENABLE ROW LEVEL SECURITY;

-- Explicitly recreate narrowly scoped Phase 2 policies
DROP POLICY IF EXISTS app_read_schema_migrations ON hackwarts.schema_migrations;
CREATE POLICY app_read_schema_migrations
  ON hackwarts.schema_migrations
  FOR SELECT
  TO hackwarts_app
  USING (true);
