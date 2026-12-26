-- Standalone optional seed script matching Migration 002 (never writes participant/team data).
-- Executed only when manually invoked; kept aligned with backend/src/database/migrations/002_seed_reference_data.sql.

SELECT version, applied_at
FROM hackwarts.schema_migrations
ORDER BY version ASC;
