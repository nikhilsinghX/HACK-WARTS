# Hackwarts Database Schema & Field Mapping (`hackwarts` schema)

Authoritative PostgreSQL database design for Hackwarts Phase 2, targeting Supabase PostgreSQL (`ap-northeast-1`, Data API disabled, Session Pooler).

---

## 1. Frontend-to-Database Field Mapping

Derived directly from [register.html](../register.html), [about.html](../about.html), [privacy.html](../privacy.html), [js/config.js](../js/config.js), and [js/main.js](../js/main.js).

### Registration Form (`register.html#reg-form`)

| Frontend Field (`name`) | Table (`hackwarts.*`) | Column | PostgreSQL Type | Required | Constraints / Validation | Reason Stored |
| --- | --- | --- | --- | --- | --- | --- |
| `name` | `participants` | `full_name` | `TEXT` | Yes (`member_position = 1`) | `NOT NULL`, trimmed len `2..120`, `is_leader = true` | Team leader identification & certificates |
| `email` | `participants` | `email` | `TEXT` | Yes (`member_position = 1`) | `NOT NULL`, len `5..254`, contains `@`, unique lower per team | Official shortlisting & logistics notifications |
| `college` | `participants` | `college` | `TEXT` | Yes (`is_leader = true`) | Nullable for members 2–5; `NOT NULL` when `is_leader = true`, len `2..180` | Institutional eligibility verification (not duplicated on `teams`) |
| `course` | `participants` | `course` | `TEXT` | Yes (`is_leader = true`) | Nullable for members 2–5; `NOT NULL` when `is_leader = true`, len `2..120` | Academic stream tracking |
| `year` | `participants` | `year_of_study` | `TEXT` | Yes (`is_leader = true`) | `IN ('1st Year','2nd Year','3rd Year','4th Year','Postgraduate')` | Year of study eligibility & stats |
| `track` | `teams` | `track_id` | `UUID` | Yes | `NOT NULL REFERENCES tracks(id) ON DELETE RESTRICT` | Hackathon track preference (`Innovate`, `Create`, `Automate`, `Beyond`) |
| `team` | `teams` | `team_name` | `TEXT` | Yes | `NOT NULL`, len `2..100`, unique lowercase while `status <> 'withdrawn'` | Team identity & shortlist display |
| `size` | `teams` | `team_size` | `SMALLINT` | Yes | `NOT NULL CHECK (team_size BETWEEN 3 AND 5)` | Enforces `MIN_TEAM`..`MAX_TEAM` (`3`–`5`) rule |
| `m2n` .. `m5n` | `participants` | `full_name` | `TEXT` | Conditional (`2..size`) | `NOT NULL`, len `2..120`, `is_leader = false`, `member_position = 2..5` | Team member roster & certificates |
| `m2e` .. `m5e` | `participants` | `email` | `TEXT` | Conditional (`2..size`) | `NOT NULL`, len `5..254`, unique lower within `team_id` | Team member verification & deduplication |
| `consent` | `consent_records` | `accepted` | `BOOLEAN` | Yes | `NOT NULL CHECK (accepted = true)` (+ `policy_version`, `accepted_at`) | Auditable consent to Rules & Privacy Notice |
| `clientToken` | `teams` + `registration_idempotency` | `client_token` / `request_fingerprint` | `TEXT` | Yes | `NOT NULL UNIQUE`, len `8..128` + 64-char SHA-256 fingerprint | Idempotency guard returning original result on replay or `409` on conflict |
| *(server generated)* | `teams` | `reference_code` | `TEXT` | Yes | `NOT NULL UNIQUE CHECK (reference_code ~ '^HW27-[A-Z0-9]{8}$')` | CSPRNG receipt lookup ID (`HW27-XXXXXXXX`, zero PII) |
| *(lifecycle state)* | `teams` | `status` | `TEXT` | Yes | `'submitted' \| 'shortlisted' \| 'approved' \| 'rejected' \| 'cancelled' \| 'checked_in' \| 'withdrawn'` | Full organizer review workflow (with `registration_status_history`) |

### Contact Form (`about.html#contact-form` / `HW_CONFIG.CONTACT_API_URL`)

| Frontend Field (`name`) | Table (`hackwarts.*`) | Column | PostgreSQL Type | Required | Constraints | Reason Stored |
| --- | --- | --- | --- | --- | --- | --- |
| `name` | `contact_messages` | `sender_name` | `TEXT` | Yes | `NOT NULL`, trimmed len `2..120` | Sender attribution for Owl Post inquiries |
| `email` | `contact_messages` | `sender_email` | `TEXT` | Yes | `NOT NULL`, len `5..254`, contains `@` | Organizer reply address |
| `topic` | `contact_messages` | `topic` | `TEXT` | Yes | `'Sponsorship Inquiry' \| 'Participant Question' \| 'Mentor / Judge Interest' \| 'General Inquiry'` | Inquiry triage category |
| `message` | `contact_messages` | `message_body` | `TEXT` | Yes | `NOT NULL`, trimmed len `5..4000` | Inquiry body when live `CONTACT_API_URL` is enabled |

---

## 2. Entity Relationship Diagram

```mermaid
erDiagram
  TRACKS ||--o{ TEAMS : "categorizes (ON DELETE RESTRICT)"
  TEAMS ||--|{ PARTICIPANTS : "contains 3..5 (ON DELETE CASCADE)"
  TEAMS ||--|{ CONSENT_RECORDS : "records acceptance (ON DELETE CASCADE)"
  TEAMS ||--o{ EMAIL_LOGS : "tracks notifications (ON DELETE SET NULL)"
  ADMIN_PROFILES ||--o{ AUDIT_LOGS : "acts on (ON DELETE SET NULL)"

  EVENT_SETTINGS {
    smallint id PK
    text event_name
    boolean reg_open
    smallint min_team_size
    smallint max_team_size
    timestamptz reg_deadline_at
  }

  TRACKS {
    uuid id PK
    text slug UK
    text name UK
    text house
    smallint display_order
    boolean is_active
  }

  TEAMS {
    uuid id PK
    text reference_code UK
    text client_token UK
    text team_name
    uuid track_id FK
    smallint team_size
    text status
    timestamptz submitted_at
  }

  PARTICIPANTS {
    uuid id PK
    uuid team_id FK
    smallint member_position
    boolean is_leader
    text full_name
    text email
    text college
    text course
    text year_of_study
  }

  CONSENT_RECORDS {
    uuid id PK
    uuid team_id FK
    text consent_type
    text policy_version
    boolean accepted
    timestamptz accepted_at
  }

  ADMIN_PROFILES {
    uuid id PK
    text email UK
    text display_name
    text role
    boolean is_active
  }

  CONTACT_MESSAGES {
    uuid id PK
    text sender_name
    text sender_email
    text topic
    text message_body
    text status
  }

  EMAIL_LOGS {
    uuid id PK
    uuid team_id FK
    text template_key
    text recipient_email
    text provider
    text status
  }

  AUDIT_LOGS {
    uuid id PK
    uuid actor_admin_id FK
    text action
    text target_type
    text target_id
    jsonb summary
  }
```

---

## 3. Data Integrity, Deletion & Concurrency Notes

- **Atomic registration transaction support (Phase 3)**: A single `BEGIN ... COMMIT` transaction can insert into `teams` (returning `id` and checking `track_id` & `event_settings.reg_open`), bulk-insert `3..5` rows into `participants`, and insert 1 row into `consent_records`. Any constraint failure automatically rolls back the entire team entry cleanly.
- **Explicit delete rules**:
  - `teams.track_id -> tracks.id`: `ON DELETE RESTRICT` prevents deleting a track that already has teams.
  - `participants.team_id -> teams.id` & `consent_records.team_id -> teams.id`: `ON DELETE CASCADE` ensures deleting a withdrawn/test team cleans up all child participant and consent rows cleanly.
  - `email_logs.team_id` & `audit_logs.actor_admin_id`: `ON DELETE SET NULL` preserves compliance/notification history even if a team or admin account is later removed.
- **Role & RLS design**:
  - All tables live in dedicated schema `hackwarts` with `ENABLE ROW LEVEL SECURITY`.
  - Supabase `anon`, `authenticated`, and PostgreSQL `PUBLIC` have `REVOKE ALL` on `hackwarts` schema, tables, and sequences.
  - `hackwarts_app` is `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS` until login password is set manually, and in Phase 2 holds **only** `USAGE ON SCHEMA hackwarts` + `SELECT ON TABLE hackwarts.schema_migrations`.

---

- **Migrations `004` & `005` Approved Schema Additions**:
  - `participants.is_active` synced via PostgreSQL trigger (`trg_participants_sync_active` / `trg_teams_cascade_active`) + partial unique index `uq_participants_active_email_lower` enforcing **1 active team per normalized email** across `submitted`, `shortlisted`, `approved`, `checked_in` while preserving historical rejected/cancelled/withdrawn entries.
  - Added `hackwarts.registration_idempotency`, `hackwarts.registration_status_history`, `hackwarts.participant_passes`, `hackwarts.email_jobs`, and `hackwarts.admin_sessions` with minimal scoped grants for `hackwarts_app` and RLS enabled across every table (`PUBLIC`/`anon`/`authenticated` remain revoked).
  - Updated `event_settings.consent_policy_version = '1.0'`, strict `3 <= min_team_size <= max_team_size <= 5`, and `retention_days_after_event = 180` (configurable; pending final organizer approval prior to any automated cleanup).
