# Hackwarts Security Architecture & Audit Report

## 1. Access Control & Privilege Separation

- **No Participant Passwords**: Public registration uses one-time CSPRNG team reference codes (`HW27-XXXXXXXX`, informational confirmation only, never treated as auth credentials) and session-scoped `clientToken` idempotency keys.
- **Database Role Isolation**:
  - `DATABASE_MIGRATION_URL` (privileged `postgres`) is isolated strictly to CLI scripts (`db:migrate`, `db:status`, `db:setup-role`, `db:create-organizer`).
  - `DATABASE_URL` (`hackwarts_app`) connects as a non-superuser, non-table-owner, `NOBYPASSRLS` role; production startup never falls back to migration credentials.
  - All tables reside in dedicated schema `hackwarts` with `ENABLE ROW LEVEL SECURITY` and `REVOKE ALL` from `PUBLIC`, `anon`, and `authenticated` (Supabase Data API remains disabled).
- **Organizer RBAC Matrix**: Revised to single administrative role (`super_admin` only) enforced strictly server-side on every `/api/admin/*` route via `requireAdminAuth` + `requirePermission(...)`, plus forward-only DB constraint `chk_admin_profiles_single_role` (`006_single_super_admin_role.sql`). Legacy `coordinator` and `reviewer` roles are rejected at Zod validation, service/CLI layers, and PostgreSQL CHECK/RLS policies without automatic promotion. No fixed maximum Super Admin count exists, and `prevent_last_super_admin_deactivation()` + `assertNotLastActiveSuperAdmin()` protect the last active Super Admin. Zero public organizer signup route exists.

## 2. Authentication, Session & CSRF Defense

- Organizers authenticate via Supabase Auth (`signInWithPassword`), matched against active rows in `hackwarts.admin_profiles`.
- Session state is backed server-side in `hackwarts.admin_sessions` (`SHA-256(rawToken)` stored; raw token never stored) and delivered via HMAC-SHA256 signed `HttpOnly; SameSite=Lax` cookie (`Secure` in HTTPS/production), paired with constant-time `timingSafeEqual` verification.
- Logout immediately revokes the database session row (`revoked_at = NOW()`), blocking token replay.
- Cookie-authenticated mutating admin requests (`POST`/`PATCH`/`PUT`/`DELETE`) enforce double-submit `X-CSRF-Token` validation and `Origin` allowlist checks.
- Login endpoint is protected by an independent brute-force rate limiter (`ADMIN_LOGIN_RATE_LIMIT_MAX=10` per 15 min) alongside global `/api` rate limiting.

## 3. Injection, XSS, Static & Transport Hardening

- **SQL Injection**: 100% parameterized `$1, $2...` PostgreSQL queries via `pg`; admin sort columns mapped strictly via fixed allowlist lookup (`ALLOWED_TEAM_SORT_COLS`).
- **XSS & CSP**: Helmet CSP (`scriptSrc: ["'self'"]`, `objectSrc: ["'none'"]`, `frameAncestors: ["'none'"]`), zero inline `<script>` tags across all HTML pages, and DOM-safe `textContent` rendering in `admin.html` & `js/main.js`.
- **CSV Formula Injection**: `escapeCsvCell()` prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'` before RFC-4180 quoting.
- **Static Allowlist (`staticFrontend.middleware.js`)**: Express serves ONLY explicit allowlisted HTML pages and `/css/`, `/js/`, `/assets/img/`, `/assets/audio/` files; `.env*`, `.git/`, `backend/`, `tests/`, `*.md`, `package.json`, `node_modules/`, and dot-prefixed segments return `404`.
- **TLS & Secrets**: `DATABASE_SSL=true` enforces `rejectUnauthorized: true` (supporting `DATABASE_SSL_CA_PATH` CA pinning), Pino redacts authorization headers, cookies, passwords, tokens, secrets, and Postgres URIs, and error responses strip stack traces in production.

## 4. Known Operational Security Reminders

- Ensure database credentials are rotated if `.env` was ever transmitted in an archive prior to `.gitignore` protection (Business Rule Decision #8).
- Keep `RESEND_WEBHOOK_SECRET` configured if enabling `/api/webhooks/resend` so unsigned delivery webhooks are rejected (`401`).

## 5. Pre-Migration Database Integrity & Hardening Review (Migrations 004–005)

- **Live Read-Only Supabase Preflight (`BEGIN READ ONLY`)**:
  - Confirmed applied migrations `001_initial_schema`, `002_seed_reference_data`, and `003_roles_and_rls` remain intact.
  - Confirmed `0` teams, `0` non-`HW27-` refs, `0` duplicate active team names, `0` duplicate active emails, `event_settings` `min_team_size=3` / `max_team_size=5` / `reg_open=true`, `relrowsecurity=true` on all 10 Phase 1–2 tables, and zero grants to `anon` or `authenticated`.
- **Active Participant & Team Integrity (`004_registration_engine.sql`)**:
  - Trigger `trg_participants_sync_active` fires `BEFORE INSERT OR UPDATE ON hackwarts.participants` (no column-list bypass on direct `is_active` updates), acquires `FOR SHARE` on parent `hackwarts.teams`, normalizes `email = LOWER(trim(email))`, and unconditionally derives `is_active` from parent team status.
  - All `004` trigger functions pin `SET search_path = hackwarts, pg_catalog`.
- **Participant Pass & Append-Only Integrity (`004_registration_engine.sql` + `admin.repository.js`)**:
  - Composite unique key `uq_participants_id_team` + composite FK `fk_participant_passes_participant_team` mathematically guarantee each pass belongs strictly to the participant's own team.
  - `enforce_pass_invariants()` blocks `status = 'active'` passes unless the parent team is `'approved'` or `'checked_in'`; `invalidate_passes_on_team_termination()` automatically invalidates active passes whenever a team moves to `'cancelled'`, `'withdrawn'`, or `'rejected'`.
  - Append-only triggers `trg_status_history_immutable` and `trg_audit_logs_immutable` reject all `UPDATE` or `DELETE` statements on `registration_status_history` and `audit_logs`.
- **Database-Level State Machine Guard (`004_registration_engine.sql`)**:
  - `enforce_team_status_transition()` (`trg_teams_enforce_status_transition` `BEFORE UPDATE OF status ON hackwarts.teams`) enforces the strict approved transition graph (`submitted` -> `shortlisted`/`rejected`/`cancelled`/`withdrawn`; `shortlisted` -> `approved`/`rejected`/`cancelled`/`withdrawn`; `approved` -> `checked_in`/`cancelled`/`withdrawn`) unconditionally inside PostgreSQL. No runtime session setting (`set_config`) or exceptional override can bypass terminal or invalid transitions.
- **Least-Privilege Runtime Grants & Command-Specific RLS (`004` & `005`)**:
  - `005` explicitly runs `REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA hackwarts FROM hackwarts_app` and revokes `PUBLIC`/`anon`/`authenticated` before restoring exact `SELECT`/`INSERT` and column-scoped `GRANT UPDATE (...)` lists (zero table-wide `UPDATE`, zero `DELETE`/`TRUNCATE`, zero access to `email_logs`, and `audit_logs` restricted to `SELECT, INSERT` only).
  - All broad `FOR ALL ... USING (true) WITH CHECK (true)` policies were removed and replaced with explicit `FOR SELECT`, `FOR INSERT`, and `FOR UPDATE` policies.
- **Shareable Archive Protection (`.gitattributes`, `.gitignore`, `package.json`)**:
  - `.gitattributes` marks `.env`, `.env.*` (`!.env.example`), `backend/.env`, `backend/.env.*` (`!backend/.env.example`), `backend/certs/`, `node_modules/`, `backend/node_modules/`, and `.git/` as `export-ignore`, paired with `npm run export:archive`.
- **Concurrency, Idempotency & Email Delivery Hardening**:
  - `registration.repository.js` serializes identical tokens via `pg_advisory_xact_lock(hashtext('reg_idem:' || clientToken))` and recovers from simultaneous `23505` `client_token` races after `ROLLBACK`, returning original idempotent results on fingerprint match or `409 IDEMPOTENCY_CONFLICT` on mismatch.
  - `admin.repository.js` uses `SAVEPOINT sp_pass_upsert` collision recovery on pass issuance and immediately transitions queued `shortlisting_notification`, `approval_notification`, and `participant_pass` `email_jobs` to `'dead_letter'` on cancellation/rejection/withdrawal.
  - `email.service.js` & `emailWorker.js` verify live team/pass status before sending, fail fast (`forceDeadLetter`) without backoff on invalidated passes/superseded notifications, pass `{ idempotencyKey }` to `resend.emails.send`, enforce a `300s` replay window in `verifyResendWebhookSignature`, and preserve monotonic `'delivered'` status in `updateDeliveryStatusByProviderId`.
