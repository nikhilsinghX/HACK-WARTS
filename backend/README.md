# Hackwarts Backend — Phase 2 Database Foundation

Modular Express.js + PostgreSQL (Supabase Session Pooler) backend foundation (`backend/`), extending Phase 1 with Zod-validated database/TLS configuration, a conservative `pg` runtime pool, versioned transactional SQL migrations, strict least-privilege role & RLS controls, `GET /api/ready`, and isolated Vitest + Supertest tests.

---

## Tech Stack (Phase 1 + Phase 2)

- **Runtime**: Node.js LTS (`>= 22.12.0`, tested on `v24.20.0`)
- **Framework**: Express.js (`^4.21.2`, ES modules `"type": "module"`)
- **PostgreSQL Driver**: `pg` (`^8.23.1`, official `node-postgres` with parameterized SQL)
- **Validation & Security**: Zod (`^4.6.7`), Helmet, CORS allowlist, `express-rate-limit`, TLS (`rejectUnauthorized: true`)
- **Logging**: Pino + `pino-http` (sanitized request paths + URI/header/token redaction)
- **Testing**: Vitest (`^5.1.2`) + Supertest (`^7.3.2`)

---

## Folder Structure

```text
backend/
├── src/
│   ├── config/
│   │   ├── database.js                  # Strict TLS & role-separated pg pool configuration
│   │   └── env.js                       # Zod environment validation (no runtime migration fallback)
│   ├── controllers/
│   │   ├── health.controller.js         # Liveness check (GET /api/health)
│   │   └── readiness.controller.js      # Database readiness check (GET /api/ready)
│   ├── database/
│   │   ├── migrations/
│   │   │   ├── 001_initial_schema.sql   # hackwarts schema, tables, FKs, CHECKs & indexes
│   │   │   ├── 002_seed_reference_data.sql # Official event_settings & 4 Hackwarts tracks
│   │   │   └── 003_roles_and_rls.sql    # hackwarts_app restricted role, minimal grants & RLS
│   │   ├── seeds/
│   │   │   └── 001_reference_check.sql  # Read-only reference verification query
│   │   ├── migrator.js                  # Transactional advisory-locked migration runner
│   │   └── pool.js                      # Singleton runtime pg.Pool & graceful shutdown
│   ├── middleware/
│   │   ├── error.middleware.js
│   │   ├── notFound.middleware.js
│   │   └── requestId.middleware.js
│   ├── repositories/
│   │   └── readiness.repository.js      # Bounded readiness SQL queries
│   ├── routes/
│   │   ├── health.routes.js
│   │   ├── readiness.routes.js
│   │   └── index.js
│   ├── scripts/
│   │   ├── check-database.js            # npm run db:check (uses DATABASE_URL)
│   │   └── migrate.js                   # npm run db:migrate & db:status (DATABASE_MIGRATION_URL)
│   ├── services/                        # Reserved for Phase 3+ registration domain services
│   ├── utils/
│   │   ├── AppError.js
│   │   └── logger.js
│   ├── validators/                      # Reserved for Phase 3+ Zod request payload schemas
│   ├── app.js
│   └── server.js
├── tests/
│   ├── database.test.js                 # Isolated Phase 2 unit & API tests
│   ├── health.test.js                   # Phase 1 liveness & security tests
│   └── integration/
│       └── database.integration.test.js # Explicitly gated live DB readiness verification
├── .env.example
├── .gitignore
├── DATABASE_SCHEMA.md                   # Complete table definitions, field mapping & ER diagram
├── package.json
├── package-lock.json
└── README.md
```

---

## Database Schema & Relationships

All application tables live inside the dedicated **`hackwarts`** schema (keeping Supabase `public`, `auth`, and `storage` untouched, with Data API disabled):

- `hackwarts.schema_migrations`: Tracks applied migration versions & SHA-256 checksums.
- `hackwarts.event_settings`: Singleton row (`id = 1`) holding event dates, venue, team bounds (`3`–`5`), theme, and `reg_open`.
- `hackwarts.tracks`: Tracks (`Innovate`, `Create`, `Automate`, `Beyond`) referenced by `teams`.
- `hackwarts.teams`: Team entries with unique `reference_code` (`HW-...`), idempotent `client_token`, `team_size` (`3..5`), and lifecycle `status`.
- `hackwarts.participants`: `3..5` members per team linked via `team_id ON DELETE CASCADE`, with leader validation (`is_leader = true` enforces `member_position = 1`, `college`, `course`, `year_of_study`).
- `hackwarts.consent_records`: Auditable policy acceptance records (`team_id ON DELETE CASCADE`, `policy_version`, `accepted_at`).
- `hackwarts.admin_profiles`: Future organizer roles (`super_admin`, `coordinator`, `reviewer`) for Supabase Auth (zero password storage).
- `hackwarts.contact_messages`: Owl Post inquiry storage aligned with `about.html#contact`.
- `hackwarts.email_logs` & `hackwarts.audit_logs`: Future Resend delivery metadata and admin audit trail.

See [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) for the complete frontend-to-database field mapping and ER diagram.

---

## Secure Credential & Supabase Setup

Supabase (`hackwarts-backend-asia`, `ap-northeast-1`, Session Pooler, Data API disabled, Automatic RLS enabled) uses tenant-scoped pooler usernames (`<role>.<project_ref>`). **Never hardcode real passwords or commit `.env`.**

### 1. Environment Variables (`backend/.env`)

| Variable | Owner / Usage | Default | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | Runtime Express & `/api/ready` (`hackwarts_app`) | *(empty)* | Must **never** use privileged `postgres` in production |
| `DATABASE_MIGRATION_URL` | Migration scripts ONLY (`db:migrate`, `db:status`) | *(empty)* | Ignored by `server.js` / `app.js` / `/api/ready` |
| `DATABASE_SSL` | `pg` SSL flag | `true` | Must remain `true` in production |
| `DATABASE_SSL_CA_PATH` | Path to Supabase PEM CA file (optional) | *(empty)* | E.g. `./certs/prod-ca-2021.crt` |
| `DATABASE_POOL_MAX` | Runtime pool connection cap | `5` | Conservative limit for Supabase Free Session Pooler |
| `DATABASE_CONNECTION_TIMEOUT_MS` | TCP/TLS connect timeout | `5000` | `500`–`60000` ms |
| `DATABASE_IDLE_TIMEOUT_MS` | Idle client reap timeout | `30000` | `1000`–`300000` ms |
| `DATABASE_QUERY_TIMEOUT_MS` | Query execution timeout | `10000` | `500`–`120000` ms |

### 2. Moving Bootstrap Credentials & Setting Up `hackwarts_app`

1. Review the SQL files under `src/database/migrations/` (`001` → `002` → `003`).
2. In your local `backend/.env` (never committed):
   - Move your initial privileged Supabase Session Pooler URI (`postgres.<project-ref>`) from `DATABASE_URL` into **`DATABASE_MIGRATION_URL`**.
3. Run migrations once approved (or execute them cleanly):
   ```powershell
   Set-Location backend
   npm run db:status
   npm run db:migrate
   ```
4. In the **Supabase Dashboard → SQL Editor** (so the secret never touches shell history or SQL files), assign a strong generated password to `hackwarts_app`:
   ```sql
   ALTER ROLE hackwarts_app WITH LOGIN PASSWORD '<STRONG_GENERATED_PASSWORD>';
   ```
5. Construct your restricted runtime Session Pooler URI using `hackwarts_app.<project-ref>` and save it as **`DATABASE_URL`** in local `backend/.env`:
   ```text
   postgresql://hackwarts_app.<project-ref>:<STRONG_GENERATED_PASSWORD>@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres
   ```

### 3. TLS Certificate Verification

`src/config/database.js` enforces `{ rejectUnauthorized: true }` whenever `DATABASE_SSL=true`.
- To pin Supabase's root CA explicitly:
  1. Download `prod-ca-2021.crt` from **Supabase Dashboard → Project Settings → Database → SSL Configuration → Download Certificate**.
  2. Save it locally outside tracked source or in a dedicated ignored cert directory (e.g. `backend/certs/prod-ca-2021.crt`, keep private keys excluded) and set `DATABASE_SSL_CA_PATH=./certs/prod-ca-2021.crt`.
- Never set `NODE_TLS_REJECT_UNAUTHORIZED=0` or `rejectUnauthorized: false`.

---

## PowerShell Commands (Run, Migrate & Verify)

### Install Dependencies

```powershell
Set-Location backend
npm install
```

### Start Server & Check Endpoints

```powershell
# Development (auto-reload)
npm run dev

# Production
npm start
```

Verify liveness (`200` regardless of DB) and database readiness (`200` when connected & migrated, `503` otherwise):

```powershell
Invoke-RestMethod -Uri "http://localhost:5000/api/health"
Invoke-RestMethod -Uri "http://localhost:5000/api/ready"
```

### Database CLI Scripts

```powershell
npm run db:status     # Reports applied vs pending migrations (uses DATABASE_MIGRATION_URL)
npm run db:migrate    # Applies pending SQL migrations transactionally (uses DATABASE_MIGRATION_URL)
npm run db:setup-role # Interactively prompts & enables LOGIN password for hackwarts_app (uses DATABASE_MIGRATION_URL)
npm run db:check      # Verifies restricted runtime connectivity & schema readiness (uses DATABASE_URL)
```

### Automated Tests

```powershell
# Isolated unit & API tests (no DB credentials or network required)
npm test

# Explicitly opted-in live integration verification (requires migrated DB; read-only)
$env:RUN_DB_INTEGRATION="true"
npm run test:integration
```

---

## Troubleshooting

- **TLS / `SELF_SIGNED_CERT_IN_CHAIN` connecting to Supabase**: Download `prod-ca-2021.crt` from Supabase Dashboard and configure `DATABASE_SSL_CA_PATH`. Never disable `DATABASE_SSL` in production.
- **HTTP `503` on `/api/ready`**: Verify `DATABASE_URL` points to `hackwarts_app.<project-ref>`, `hackwarts_app` has `LOGIN` + password set, and all 3 migrations (`001`, `002`, `003`) are applied via `npm run db:status`.
- **Sandbox `EACCES 127.0.0.1` in local AI sandboxes**: Windows restricted sandboxes block binding ephemeral sockets for Supertest; run `npm test` directly in Windows PowerShell.

---

## Production Deployment Considerations (Render & Vercel)

- Configure **`DATABASE_URL`** (restricted `hackwarts_app.<project-ref>`) on Render; omit `DATABASE_MIGRATION_URL` from normal web service runtime environments and keep explicit `CORS_ORIGINS` + `DATABASE_SSL=true`.
- Keep Render `trust proxy` = `1` (automatic when `NODE_ENV=production`).
- Keep `backend/` and `**/.env*` ignored from Vercel static builds via `.vercelignore` when merging to `main` (deferred until deployment approval).
