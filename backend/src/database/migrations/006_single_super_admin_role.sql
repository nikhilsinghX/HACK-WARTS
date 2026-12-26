-- Migration 006 (Forward-Only): Single Administrative Role Architecture (super_admin only)
-- Preserves applied migrations 001–005 and all existing data intact.
-- Never automatically promotes non-super_admin accounts.
-- Apply manually to hosted Supabase after review via: npm run db:migrate

-- 1. Safety guard: refuse to tighten constraint if unapproved coordinator/reviewer accounts exist
DO $$
DECLARE
  non_super_count INTEGER;
BEGIN
  SELECT COUNT(*)::int INTO non_super_count
  FROM hackwarts.admin_profiles
  WHERE role <> 'super_admin';

  IF non_super_count > 0 THEN
    RAISE EXCEPTION 'Cannot apply migration 006: % non-super_admin organizer account(s) exist and must be explicitly reviewed before tightening roles', non_super_count;
  END IF;
END
$$;

-- 2. Tighten admin_profiles role column default and CHECK constraint to single role: 'super_admin'
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'hackwarts.admin_profiles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE hackwarts.admin_profiles DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$$;

ALTER TABLE hackwarts.admin_profiles
  ALTER COLUMN role SET DEFAULT 'super_admin';

ALTER TABLE hackwarts.admin_profiles
  ADD CONSTRAINT chk_admin_profiles_single_role CHECK (role = 'super_admin');

-- 3. Tighten admin_profiles RLS write policies to permit 'super_admin' only
DROP POLICY IF EXISTS app_insert_admin_profiles ON hackwarts.admin_profiles;
CREATE POLICY app_insert_admin_profiles
  ON hackwarts.admin_profiles FOR INSERT TO hackwarts_app
  WITH CHECK (role = 'super_admin');

DROP POLICY IF EXISTS app_update_admin_profiles ON hackwarts.admin_profiles;
CREATE POLICY app_update_admin_profiles
  ON hackwarts.admin_profiles FOR UPDATE TO hackwarts_app
  USING (true) WITH CHECK (role = 'super_admin');

-- 4. Database-level safeguard: prevent accidental deactivation or removal of the last active Super Admin
CREATE OR REPLACE FUNCTION hackwarts.prevent_last_super_admin_deactivation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = hackwarts, pg_catalog
AS $$
DECLARE
  other_active_exists BOOLEAN;
BEGIN
  IF OLD.role = 'super_admin' AND OLD.is_active = true THEN
    IF TG_OP = 'DELETE' OR NEW.is_active = false OR NEW.role <> 'super_admin' THEN
      -- Serialize concurrent organizer updates so two active Super Admins cannot mutually disable each other to zero
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('hackwarts.super_admin_liveness'));

      SELECT EXISTS (
        SELECT 1
        FROM hackwarts.admin_profiles
        WHERE id <> OLD.id
          AND role = 'super_admin'
          AND is_active = true
      ) INTO other_active_exists;

      IF NOT other_active_exists THEN
        RAISE EXCEPTION 'Cannot deactivate or remove the last active Super Admin account'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_admin_profiles_protect_last_active ON hackwarts.admin_profiles;
CREATE TRIGGER trg_admin_profiles_protect_last_active
  BEFORE UPDATE OR DELETE ON hackwarts.admin_profiles
  FOR EACH ROW
  EXECUTE FUNCTION hackwarts.prevent_last_super_admin_deactivation();
