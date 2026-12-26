# Hackwarts — Master Development Prompt

This document records the authoritative continuation roadmap (Phases 1 through 9) governing backend, frontend integration, testing, and deployment preparation for the Hackwarts repository. All business rule decisions in [Hackwarts_Business_Rule_Decisions.md](./Hackwarts_Business_Rule_Decisions.md) supersede conflicting early suggestions.

---

## Core Technology Stack

- **Runtime & Web**: Node.js LTS (`>= 22.12.0`), Express.js (`type: module`), ES Modules
- **Database & Auth**: PostgreSQL on Supabase (`ap-northeast-1`, dedicated `hackwarts` schema, Session Pooler, strict TLS `rejectUnauthorized: true`, Supabase Data API disabled), `pg` (`node-postgres`), Supabase Auth for organizers (no participant password accounts)
- **Validation & Security**: Zod, Helmet, CORS allowlist, `express-rate-limit`, Pino structured logging, strict server-side RBAC + RLS + PostgreSQL least-privilege grants
- **Documents & Email**: PDFKit (personalized participant entry passes), Resend + PostgreSQL persistent queue (mock mode in dev/testing)
- **Testing**: Vitest, Supertest, live browser verification (Playwright/CDP where available)
- **Hosting Targets (Prepared, Not Auto-Deployed)**: Vercel (frontend static), Render (backend Node web service)

---

## Phase Roadmap Summary

1. **Phase 1 & 1.1 (Complete)**: Express app/server split, Zod env validation, security middleware, Pino logging, `/api/health`, zero-vulnerability dependency remediation (`zod@^4.6.7`, `vitest@^5.1.2`, `nodemon@3.1.11`), Vitest + Supertest suite.
2. **Phase 2 (Operational)**: `pg` singleton pool, verified TLS (`DATABASE_SSL_CA_PATH`), role separation (`DATABASE_MIGRATION_URL` vs restricted `hackwarts_app` `DATABASE_URL`), transactional advisory-locked migrator (`001`–`003`), `/api/ready`, `db:check`, `db:status`, `db:migrate`, `db:setup-role`.
3. **Phase 3 — Registration Engine**:
   - Migration `004`+ (preserving `001`–`003` untouched): `approved`/`cancelled` statuses, `registration_status_history`, idempotency storage/fingerprinting, active-team normalized email uniqueness, `email_jobs` queue table, `participant_passes` table, minimal `hackwarts_app` grants & RLS.
   - Public endpoints: `GET /api/event`, `GET /api/tracks`, `POST /api/registrations`, `POST /api/contact`.
   - Atomic workflow: Zod validation, open/deadline check, team size `3–5`, active track & leader verification, email normalization & active-team duplicate check, consent v1.0 recording, idempotent `clientToken` handling, `HW27-XXXXXXXX` CSPRNG reference generation, transaction with rollback, persistent confirmation email job.
4. **Phase 4 — Organizer Authentication & Security**:
   - Supabase Auth organizer verification (no participant passwords, no unrestricted organizer signup).
   - Login, logout, HTTP-only signed/verified session handling, expiration handling, protected `/api/admin/*` routes, server-side RBAC (`super_admin`, `coordinator`, `reviewer`), audit logs, brute-force/CSRF/XSS/SQLi hardening.
5. **Phase 5 — Admin Dashboard**:
   - Dark-blue and golden Hackwarts Organizer UI + `/api/admin/*` endpoints: live statistics, registration table/search/pagination/filtering/sorting, team & participant details, remarks, status history, confirmed state transitions (`shortlisted`, `approved`, `rejected`, `cancelled`, `checked_in`), event & track settings (`3–5` invariant), formula-safe CSV exports (`super_admin` + `coordinator`), Owl Post contact management (`received`, `replied`, `archived`), email jobs & audit logs.
6. **Phase 6 — Automated Emails & PDF Entry Passes**:
   - Personalized PDFKit official passes (generated only after approval, invalidated on cancel/withdraw, no QR code).
   - PostgreSQL persistent email job queue with concurrency locking (`SKIP LOCKED`), retry limits, exponential backoff, graceful worker shutdown, Resend integration + dev/test mock transport, webhook signature verification if enabled.
7. **Phase 7 — Frontend–Backend Integration**:
   - Connect `register.html`, `event.html`, `about.html`, `js/config.js`, `js/main.js` cleanly to backend APIs while preserving all visual styles, cursors, fog, audio, Hall of Legends, Owl Post, Hero/Ink/Envelope animations, and existing regression checks. Remove production demo fallback.
8. **Phase 8 — Single-Command Startup & Complete Testing**:
   - Root `package.json` (`npm run dev` on port `5000`), unified Express serving allowlisted static frontend + admin + `/api/*` + managed email worker lifecycle, strict static file allowlist blocking `.env`, `backend/`, `.git/`, tests, and internal docs. End-to-end workflow + dependency audit verification.
9. **Phase 9 — Deployment Preparation & Final Documentation**:
   - Render/Vercel/Supabase/Resend configuration templates & complete documentation suite (`README.md`, `DEVELOPMENT_STATUS.md`, `DATABASE_SCHEMA.md`, `API_DOCUMENTATION.md`, `LOCAL_SETUP.md`, `SUPABASE_SETUP.md`, `EMAIL_SETUP.md`, `ADMIN_GUIDE.md`, `TESTING_REPORT.md`, `SECURITY_REPORT.md`, `DEPLOYMENT_GUIDE.md`, `FINAL_IMPLEMENTATION_REPORT.md`) without live deployment.

---

## Execution & Approval Guardrails

- Never modify applied migrations `001`–`003`.
- Prepare new SQL migrations (`004`+) for project owner review before executing against hosted Supabase.
- Never deploy live, activate paid services, send real test emails, or print/commit private credentials.
- Update `DEVELOPMENT_STATUS.md` honestly after each phase, distinguishing local/mocked verification from pending hosted verification.
