# Supabase Setup & Security Guide

Target project: `hackwarts-backend-asia` (`ap-northeast-1`, Free Plan, Data API disabled, Automatic RLS enabled, Session Pooler).

## 1. TLS Certificate Pinning

1. In Supabase Dashboard → **Project Settings → Database → SSL Configuration**, click **Download Certificate** (`prod-ca-2021.crt`).
2. Save it to `backend/certs/prod-ca-2021.crt` (already excluded by `.gitignore`).
3. Set `DATABASE_SSL=true` and `DATABASE_SSL_CA_PATH=./certs/prod-ca-2021.crt` in `backend/.env`.
4. Never set `rejectUnauthorized: false` or `NODE_TLS_REJECT_UNAUTHORIZED=0`.

## 2. Role Separation (`postgres` vs `hackwarts_app`)

- Put the privileged `postgres.<project-ref>` URI **only** in `DATABASE_MIGRATION_URL`.
- Put the restricted `hackwarts_app.<project-ref>` URI in `DATABASE_URL`.
- Production Express startup refuses fallback from `DATABASE_URL` to `DATABASE_MIGRATION_URL`.

## 3. Reviewing & Applying Migrations

Migrations live under `backend/src/database/migrations/`:
1. `001_initial_schema.sql` *(applied)*
2. `002_seed_reference_data.sql` *(applied)*
3. `003_roles_and_rls.sql` *(applied)*
4. `004_registration_engine.sql` *(pending review — lifecycle statuses, `HW27-` check update, active-email trigger, idempotency, email jobs, passes, Phase 3 grants & RLS)*
5. `005_organizer_and_delivery.sql` *(pending review — `review_remarks`, `admin_sessions`, Phase 4–6 grants & RLS)*

Inspect first, then apply with owner approval:
```powershell
Set-Location backend
npm run db:status
npm run db:migrate
```

If `003` was already run, ensure `hackwarts_app` has `LOGIN` configured via:
```powershell
npm run db:setup-role
```

## 4. Supabase Auth & First Organizer Provisioning

1. Keep **Supabase Auth → Signups**: disable unrestricted public signups in Auth settings (or keep invite-only / manual Dashboard creation).
2. In Supabase Dashboard → **Authentication → Users → Add User**, create your first organizer email + strong password and copy the generated **User UID**.
3. Copy `Project URL` → `SUPABASE_URL` and `anon public` key → `SUPABASE_ANON_KEY` into `backend/.env` (never expose `service_role` key).
4. Provision the matching `super_admin` record in PostgreSQL:
```powershell
Set-Location backend
npm run db:create-organizer -- --id "<USER_UUID>" --email "you@example.com" --name "Organizer Name" --role super_admin
```
5. Log in at `http://localhost:5000/admin`.
