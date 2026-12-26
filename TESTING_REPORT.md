# Hackwarts Testing Report

Last updated: 2026-12-15 (Branch: `backend-development`)

---

## 1. Backend & End-to-End Automated Test Suite (`npm test` / Vitest v5.1.2 + Supertest)

Executed from project root via `npm test` (`vitest run --exclude tests/integration/**`):

| Test Suite | Tests Passed | Key Coverage Verified |
| --- | --- | --- |
| `backend/tests/health.test.js` | **10 / 10** | Env defaults, production CORS enforcement, `GET /api/health` schema & ISO-8601 timestamp, Helmet headers, `X-Request-Id`, structured 404, CORS allow/block, `INVALID_JSON`, isolated rate limiting, sanitized production 500s |
| `backend/tests/database.test.js` | **15 / 15** | DB URL separation, strict TLS (`rejectUnauthorized: true`, PEM CA read), pool bounds, `GET /api/ready` 200/503, missing DB URL, safe error redaction, parameterized readiness SQL, transactional advisory-locked migrator, `001`–`006` SQL constraint/trigger/composite-FK/append-only/least-privilege RLS & last-Super-Admin invariants, `setup-app-role.js` escaping & safety |
| `backend/tests/registration.test.js` | **12 / 12** | `HW27-XXXXXXXX` CSPRNG format (200 unique checks), `GET /api/event` & `GET /api/tracks`, atomic transaction (team + participants + consent `1.0` + history + idempotency + email job), reference collision retry, advisory lock + simultaneous `23505` `client_token` idempotent recovery & `409 IDEMPOTENCY_CONFLICT`, closed registration/deadline, same-team & active cross-team duplicate email guards, concurrent email `23505` races, rollback on mid-transaction failure, `POST /api/contact` |
| `backend/tests/auth.test.js` | **4 / 4** | Single-role `super_admin` permission matrix (rejects `coordinator`/`reviewer`/unsupported roles), production `ADMIN_SESSION_SECRET` guard, multi-Super-Admin independent sessions & CSRF tokens, logout session revocation leaving peer session active, per-admin audit attribution, expired session check, legacy-role rejection (`403`), login brute-force rate limit (`429`), Bearer token verification, non-provisioned account block |
| `backend/tests/admin_and_delivery.test.js` | **6 / 6** | Unauthenticated (`401`) & legacy-role (`403`) blocks, unlimited `super_admin` provisioning, `coordinator`/`reviewer` rejection (`400` + CLI check), last-active Super Admin protection, `confirmed: true` guard, pass generation & invalidation, blocked PDF download (`409`), CSV formula-injection neutralization, Owl Post `replyRecorded` guard, PDFKit entry pass `%PDF-`, PostgreSQL worker `SKIP LOCKED`, invalidated pass immediate `dead_letter` gate, Resend `{ idempotencyKey }`, Svix `300s` replay & monotonic webhook delivery |
| `backend/tests/e2e_workflow.test.js` | **2 / 2** | Allowlisted static serving (`/`, `/admin`, `/js/config.js`) + `404` on `/.env`, `/backend/.env`, `/.git/HEAD`, `/backend/src/server.js`, `/DEVELOPMENT_STATUS.md`, `/package.json`, traversal; complete workflow `Registration -> Worker Confirmation -> Organizer Login -> Shortlist -> Approve -> PDF Pass Download -> Pass Delivery -> Audit Trail` |
| **Total Backend & E2E Unit Suite** | **49 / 49** | `6 passed (6)` files |

## 2. Isolated PostgreSQL 18 & Live Supabase Read-Only Verification

- **Isolated Local PostgreSQL 18 Real-DB Suite (`001`–`006`)**: Executed on a temporary local PostgreSQL 18 cluster (`127.0.0.1:54399`, cleaned up afterward; zero writes to hosted Supabase):
  - Applied migrations `001`–`006` cleanly via `migrator.js` (`GET /api/ready` / `checkDatabaseReadiness` returned `{ ready: true, status: "ready", database: "connected" }`).
  - Audited `information_schema.table_privileges`, `information_schema.column_privileges`, `pg_roles`, and `pg_policies`: `0` table-wide `UPDATE` leaks, `0` `DELETE`/`TRUNCATE`/`REFERENCES`/`TRIGGER` grants, `0` `FOR ALL` policies, RLS enabled on all tables, and `anon`/`authenticated`/`email_logs` access denied (`42501`).
  - Verified single-role `super_admin` enforcement & last-active protection: inserting `coordinator` failed `chk_admin_profiles_single_role`; provisioning `6` additional Super Admins (`7` total) succeeded; disabling the sole remaining active Super Admin failed (`trg_admin_profiles_protect_last_active`); concurrent mutual deactivation of the last 2 active Super Admins preserved at least 1 active Super Admin.
  - Verified as runtime role `hackwarts_app`: direct SQL `submitted -> approved` jump AND `set_config('hackwarts.override_admin_id', ...)` spoofing attempts blocked unconditionally by `trg_teams_enforce_status_transition`; direct `teams.team_name` & `participants.is_leader` updates denied (`42501`); direct `is_active = false` tampering overridden back to `true` by `trg_participants_sync_active`; unapproved/cross-team pass inserts rejected (`23503`); concurrent duplicate `clientToken` calls deduplicated cleanly (`1` created + `1` replayed); concurrent `shortlisted -> approved` calls yielded `1` approved (`3` passes) + `1` `SAME_STATUS`; cancellation invalidated passes, deactivated participants, moved queued pending pass jobs to `dead_letter`, and allowed clean email re-registration; `audit_logs` & `registration_status_history` updates/deletes blocked; `SKIP LOCKED` email worker (`5` processed, `3` sent) & monotonic webhook progression passed.
- **Hosted Supabase Read-Only Checks (`DATABASE_MIGRATION_URL` / `hackwarts_app`)**:
  - `npm run db:status`: `001`–`005` applied (`checksumMatch: true`), `006_single_super_admin_role` pending manual owner execution.
  - `SELECT role, is_active, COUNT(*) FROM hackwarts.admin_profiles GROUP BY role, is_active`: `[{"role":"super_admin","is_active":true,"count":1}]` (`0` coordinator/reviewer rows).
  - `RUN_DB_INTEGRATION=true npm run test:integration`: returned `503` (expected until owner manually runs `npm run db:migrate` to apply pending `006_single_super_admin_role.sql`).

## 3. Frontend Preservation Checks

- Post-revision syntax check: `node --check js/main.js`, `js/admin.js`, `js/art.js`, `js/config.js` passed (`0` syntax errors).
- Post-revision Node DOM VM check (`verify_admin_ui_dom.mjs` across all 6 public HTML pages): confirmed `#admin-council-link` (`href="/admin"`) renders **after** `#fx-toggle` strictly on `index.html` (`data-page="home"`) and is absent on `about.html`, `event.html`, `legends.html`, `register.html`, and `privacy.html`.
- Live headless Chrome CDP browser verification on `http://localhost:5055` could not run in this environment because Chrome remote debugging (`DevToolsActivePort`) was unavailable (`ENOENT`); mobile CSS layout relies on `.footer-meta-links { flex-wrap: wrap }` inspection rather than rendered pixel capture.
- Earlier Phase 7 Node DOM VM runs: `test_owl_post.mjs` (**PASS 1–6**), `test_track_reveal.mjs` (**PASS 1–4**), `test_spell_dom.mjs` (**PASSED**), `test_legends.mjs` (**PASS 1–3**) passed prior to current Admin Council footer & single-role `admin.js` revisions.

## 4. Dependency Security Audits

- `backend`: `npm audit` → **`found 0 vulnerabilities`** (219 packages audited)
- `backend`: `npm audit --omit=dev` → **`found 0 vulnerabilities`**
- `npm install-scripts ls`: **`No packages with unreviewed install scripts.`**

## 5. Pending Live Integration & Capacity Notes

- Live database execution of Phase 3–6 endpoints and live Resend/Supabase Auth tests require owner-approved Migration `004` & `005` execution and external credentials (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ADMIN_SESSION_SECRET`).
- End-to-end load capacity for 2,000–3,000 students has not been load-tested against live Supabase Free Session Pooler (`DATABASE_POOL_MAX=5`); conduct a staging benchmark prior to public launch.
