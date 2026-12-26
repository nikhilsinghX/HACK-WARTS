-- Phase 2 Migration 002: Authoritative Reference Configuration & Hackathon Tracks
-- Values sourced directly from frontend js/config.js without inventing participant/team data.

INSERT INTO hackwarts.event_settings (
  id,
  event_name,
  tagline,
  organizer,
  venue,
  reg_open,
  min_team_size,
  max_team_size,
  core_theme,
  preferred_domain,
  timezone,
  event_start_at,
  event_end_at,
  reg_deadline_at
) VALUES (
  1,
  'Hackwarts',
  'Where Magic Meets Code',
  'HackSphere',
  'Inderprastha Engineering College (IPEC), Ghaziabad',
  true,
  3,
  5,
  'Open Innovation',
  'Web3',
  'Asia/Kolkata',
  '2027-02-13T09:00:00+05:30'::timestamptz,
  '2027-02-14T09:00:00+05:30'::timestamptz,
  '2027-01-30T23:59:00+05:30'::timestamptz
)
ON CONFLICT (id) DO UPDATE SET
  event_name = EXCLUDED.event_name,
  tagline = EXCLUDED.tagline,
  organizer = EXCLUDED.organizer,
  venue = EXCLUDED.venue,
  reg_open = EXCLUDED.reg_open,
  min_team_size = EXCLUDED.min_team_size,
  max_team_size = EXCLUDED.max_team_size,
  core_theme = EXCLUDED.core_theme,
  preferred_domain = EXCLUDED.preferred_domain,
  timezone = EXCLUDED.timezone,
  event_start_at = EXCLUDED.event_start_at,
  event_end_at = EXCLUDED.event_end_at,
  reg_deadline_at = EXCLUDED.reg_deadline_at,
  updated_at = NOW();

INSERT INTO hackwarts.tracks (slug, name, house, description, display_order, is_active)
VALUES
  ('innovate', 'Innovate', 'green', 'Open Innovation for real-world impact', 1, true),
  ('create', 'Create', 'burgundy', 'Design, Web3 & digital experiences', 2, true),
  ('automate', 'Automate', 'teal', 'AI agents, tools & productivity', 3, true),
  ('beyond', 'Beyond', 'navy', 'Bold ideas & decentralized futures', 4, true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  house = EXCLUDED.house,
  description = EXCLUDED.description,
  display_order = EXCLUDED.display_order,
  is_active = EXCLUDED.is_active,
  updated_at = NOW();
