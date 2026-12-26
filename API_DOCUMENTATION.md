# Hackwarts API Documentation

Base URL (Unified Local Dev): `http://localhost:5000/api`

All JSON errors follow:
```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message",
    "details": []
  },
  "requestId": "uuid-or-trace-id"
}
```

---

## 1. System & Health Endpoints

- **`GET /api/health`** — Application liveness (`200`). Never depends on PostgreSQL.
  - Response: `{ "success": true, "status": "healthy", "service": "hackwarts-backend", "version": "1.0.0", "timestamp": "..." }`
- **`GET /api/ready`** — Database readiness via restricted `hackwarts_app` pool (`200` when connected + migrations applied; safe `503 SERVICE_UNAVAILABLE` otherwise).
  - Response (`200`): `{ "success": true, "status": "ready", "database": "connected" }`

---

## 2. Public Endpoints

### `GET /api/event`
Returns active public configuration from `hackwarts.event_settings` (`regOpen`, `minTeamSize` (`3`), `maxTeamSize` (`5`), `eventStartAt`, `eventEndAt`, `regDeadlineAt`, `venue`, `consentPolicyVersion` (`1.0`), `retentionDaysAfterEvent` (`180`)).

### `GET /api/tracks`
Returns active hackathon tracks ordered by `display_order`.

### `POST /api/registrations`
Atomically validates & creates team + `3..5` normalized participants + consent record (`1.0`) + status history + idempotency fingerprint + leader confirmation email job.
- **Body**: `{ name, email, college, course, year, track, team, size, m2n, m2e, ... m5n, m5e, consent: true|"on", policyVersion?: "1.0", clientToken }`
- **Responses**:
  - `201 Created`: `{ success: true, idempotent: false, reference: "HW27-XXXXXXXX", status: "submitted", teamName, teamSize, track: { slug, name }, submittedAt }`
  - `200 OK` (idempotent repeat with same `clientToken` & equivalent payload): `idempotent: true` + original `reference`
  - `400 VALIDATION_ERROR` / `INVALID_TRACK` / `INVALID_TEAM_SIZE`
  - `403 REGISTRATION_CLOSED`
  - `409 DUPLICATE_PARTICIPANT_EMAIL` (email active on another active team) | `DUPLICATE_TEAM_NAME` | `IDEMPOTENCY_CONFLICT`

### `POST /api/contact`
Stores Owl Post inquiries (`name`, `email`, `topic`, `message`) into `hackwarts.contact_messages` with initial status `received` (UI label: `"New message"`).
- **Responses**: `201 Created` `{ success: true, id, status: "received", label: "New message", createdAt }`

---

## 3. Organizer Authentication (`/api/admin/auth`)

- **`POST /api/admin/auth/login`** — Rate-limited (`10/15min`). Authenticates via Supabase Auth + active `hackwarts.admin_profiles`. Sets `HttpOnly` `hw_admin_session` cookie + readable `hw_csrf` cookie, returning `{ success: true, admin, csrfToken, expiresAt }`.
- **`POST /api/admin/auth/logout`** *(Auth + CSRF)* — Revokes server-side session row in `hackwarts.admin_sessions` and clears cookies.
- **`GET /api/admin/auth/me`** *(Auth)* — Returns active organizer profile, role, `permissions[]`, and `csrfToken`.

*Note: All mutating `/api/admin/*` routes authenticated via cookie require `X-CSRF-Token` matching `hw_csrf`. Bearer JWT (`Authorization: Bearer <token>`) is also supported for API clients.*

---

## 4. Protected Admin Endpoints (`/api/admin/*`)

| Method & Path | Required Permission | Purpose |
| --- | --- | --- |
| `GET /api/admin/stats` | `view_dashboard` | Live totals, status counts, track breakdown, email stats, recent teams |
| `GET /api/admin/teams` | `view_registrations` | Search (`q`), filter (`status`, `track`), sort, paginate (`page`, `limit`) |
| `GET /api/admin/teams/:id` | `view_registrations` | Full team profile, participants, consents, passes, history & email jobs |
| `PATCH /api/admin/teams/:id/remarks` | `record_remarks` | Save review remarks + audit log |
| `POST /api/admin/teams/:id/status` | `shortlist_teams` (`shortlisted`) or `decide_teams` (final) | Enforces state machine (`submitted -> shortlisted -> approved -> checked_in`, etc.), requires `confirmed: true` for `approved`/`rejected`/`cancelled`, generates/invalidates passes & queues email jobs |
| `PATCH /api/admin/participants/:id` | `manage_participants` | Correct participant details safely |
| `GET /api/admin/exports/teams.csv` | `export_data` | Formula-safe CSV export (`status`/`track` filters) + audit log |
| `GET /api/admin/exports/participants.csv` | `export_data` | Formula-safe participant CSV export + audit log |
| `GET /api/admin/passes/:id/pdf` | `view_registrations` | Streams PDFKit personalized pass (`409 PASS_INVALIDATED` if inactive) |
| `GET /api/admin/contact-messages` | `manage_contact` | List Owl Post inquiries (`status` filter) |
| `PATCH /api/admin/contact-messages/:id` | `manage_contact` | Mark `replied` (requires `replyRecorded: true`) or `archived` |
| `GET /api/admin/email-jobs` | `manage_emails` | View queued/sent/failed/dead-letter jobs |
| `POST /api/admin/email-jobs/:id/retry` | `manage_emails` | Requeue `failed` or `dead_letter` job safely |
| `GET /api/admin/event-settings` | `view_dashboard` | View event configuration & tracks |
| `PATCH /api/admin/event-settings` | `manage_settings` (`super_admin`) | Toggle registration open/close, dates, venue, team bounds (`3–5` invariant) |
| `PATCH /api/admin/tracks/:id` | `manage_settings` (`super_admin`) | Update/toggle track visibility |
| `GET/POST/PATCH /api/admin/organizers` | `manage_organizers` (`super_admin`) | Provision/update organizer roles (`super_admin`, `coordinator`, `reviewer`) |
| `GET /api/admin/audit-logs` | `view_audit_logs` (`super_admin`) | Inspect append-only administrative audit logs |

## 5. Webhooks

- **`POST /api/webhooks/resend`** — Verifies `svix-id`, `svix-timestamp`, and HMAC-SHA256 `svix-signature` against `RESEND_WEBHOOK_SECRET` and updates `email_jobs.status` (`delivered` / `failed`).
