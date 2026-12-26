# Local Development Setup Guide (Windows PowerShell)

## Prerequisites

- **Node.js**: `>= 22.12.0` (verified on `v24.20.0`)
- **npm**: `>= 10.x` (verified on `11.19.0`)
- Supabase PostgreSQL database (`hackwarts-backend-asia`) & downloaded Root CA (`prod-ca-2021.crt`) for live database mode

## 1. Install Dependencies

```powershell
Set-Location backend
npm install
Set-Location ..
```

## 2. Configure `backend/.env`

Copy `backend/.env.example` to `backend/.env` (never commit `.env`) and set:
- `CORS_ORIGINS=http://localhost:5000,http://127.0.0.1:5000`
- `DATABASE_URL` (restricted `hackwarts_app.<project-ref>` session pooler URI)
- `DATABASE_MIGRATION_URL` (privileged `postgres.<project-ref>` URI — migrations/CLI only)
- `DATABASE_SSL=true` and `DATABASE_SSL_CA_PATH=./certs/prod-ca-2021.crt`
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ADMIN_SESSION_SECRET` (optional until live Auth testing)
- `EMAIL_MODE=mock` (default safe dev setting)

## 3. Single-Command Application Startup

Start frontend + admin portal + REST APIs + background email worker on `http://localhost:5000`:

```powershell
npm run dev
```

Pages served locally:
- Public site: `http://localhost:5000/`
- Registration: `http://localhost:5000/register.html`
- Hall of Legends: `http://localhost:5000/legends.html`
- Organizer Admin Council: `http://localhost:5000/admin`
- Liveness API: `http://localhost:5000/api/health`
- DB Readiness API: `http://localhost:5000/api/ready`

## 4. Database & Test Commands

```powershell
npm run db:status          # Inspect applied vs pending SQL migrations
npm run db:migrate         # Apply pending reviewed migrations (requires approval)
npm run db:check           # Verify restricted hackwarts_app connection & readiness
npm test                   # Run all isolated Vitest unit, API & E2E suites
$env:RUN_DB_INTEGRATION="true"; npm run test:integration   # Read-only live DB readiness check
```
