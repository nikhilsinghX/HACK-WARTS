import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { generateRegistrationReference } from "../src/utils/registration.js";

function buildConfig() {
  return parseEnv({
    NODE_ENV: "test",
    CORS_ORIGINS: "http://localhost:5500",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgresql://hackwarts_app:pass@pooler.example.com:5432/postgres"
  });
}

function makeValidPayload(overrides = {}) {
  return {
    name: "Harry Potter",
    email: "  HARRY@College.EDU ",
    college: "IPEC, Ghaziabad",
    course: "B.Tech CSE",
    year: "2nd Year",
    track: "Innovate",
    team: "Gryffindor Builders",
    size: "3",
    m2n: "Hermione Granger",
    m2e: "hermione@college.edu",
    m3n: "Ron Weasley",
    m3e: "ron@college.edu",
    consent: "on",
    clientToken: "tok-valid-12345678",
    ...overrides
  };
}

/**
 * In-memory transactional SQLite-like harness mocking PostgreSQL BEGIN/SAVEPOINT/COMMIT/ROLLBACK for Registration tests.
 */
function createMockRegistrationPool({
  regOpen = true,
  deadline = "2027-01-30T23:59:00+05:30",
  activeEmails = [],
  activeTeamNames = [],
  existingIdem = new Map(),
  failAtSqlSubstring = null,
  simulateConcurrencyEmailRace = false,
  simulateRefCollisionOnce = false,
  simulateConcurrentClientTokenRace = false,
  concurrentTokenRecord = null
} = {}) {
  const executed = [];
  const committedState = {
    teams: [],
    participants: [],
    consents: [],
    history: [],
    idempotency: new Map(existingIdem),
    emailJobs: [],
    contactMessages: []
  };

  let txSnapshot = null;
  let refCollideDone = false;

  const client = {
    query: vi.fn(async (sql, params = []) => {
      executed.push({ sql: sql.trim(), params });
      if (failAtSqlSubstring && sql.includes(failAtSqlSubstring)) {
        throw new Error("Simulated DB constraint failure");
      }

      const trimmed = sql.trim();
      if (trimmed === "BEGIN") {
        txSnapshot = structuredClone(committedState);
        return { rows: [] };
      }
      if (trimmed === "COMMIT") {
        txSnapshot = null;
        return { rows: [] };
      }
      if (trimmed === "ROLLBACK") {
        if (txSnapshot) {
          Object.assign(committedState, txSnapshot);
          txSnapshot = null;
        }
        if (simulateConcurrentClientTokenRace && concurrentTokenRecord) {
          committedState.idempotency.set(concurrentTokenRecord.client_token, concurrentTokenRecord);
        }
        return { rows: [] };
      }
      if (trimmed.startsWith("SAVEPOINT") || trimmed.startsWith("RELEASE SAVEPOINT") || trimmed.startsWith("ROLLBACK TO SAVEPOINT")) {
        return { rows: [] };
      }

      if (trimmed.includes("FROM hackwarts.registration_idempotency")) {
        const entry = committedState.idempotency.get(params[0]);
        return { rows: entry ? [entry] : [] };
      }

      if (trimmed.includes("FROM hackwarts.event_settings")) {
        return {
          rows: [
            {
              id: 1,
              event_name: "Hackwarts",
              tagline: "Where Magic Meets Code",
              organizer: "HackSphere",
              venue: "IPEC, Ghaziabad",
              reg_open: regOpen,
              min_team_size: 3,
              max_team_size: 5,
              core_theme: "Open Innovation",
              preferred_domain: "Web3",
              timezone: "Asia/Kolkata",
              event_start_at: "2027-02-13T09:00:00+05:30",
              event_end_at: "2027-02-14T09:00:00+05:30",
              reg_deadline_at: deadline,
              consent_policy_version: "1.0",
              retention_days_after_event: 180,
              updated_at: "2026-12-15T00:00:00Z"
            }
          ]
        };
      }

      if (trimmed.includes("FROM hackwarts.tracks")) {
        const allTracks = [
          { id: "t-1", slug: "innovate", name: "Innovate", house: "green", description: "Open Innovation", display_order: 1, is_active: true },
          { id: "t-2", slug: "create", name: "Create", house: "burgundy", description: "Web3", display_order: 2, is_active: true }
        ];
        if (params[0]) {
          const target = String(params[0]).toLowerCase();
          return { rows: allTracks.filter((t) => t.slug === target || t.name.toLowerCase() === target) };
        }
        return { rows: allTracks };
      }

      if (trimmed.includes("FROM hackwarts.teams")) {
        const lowerName = String(params[0]).toLowerCase();
        const found = activeTeamNames.includes(lowerName) || committedState.teams.some((t) => t.team_name.toLowerCase() === lowerName);
        return { rows: found ? [{ id: "existing-team" }] : [] };
      }

      if (trimmed.includes("FROM hackwarts.participants")) {
        const checkList = params[0] || [];
        const matched = checkList.filter(
          (em) => activeEmails.includes(em) || committedState.participants.some((p) => p.email === em && p.is_active)
        );
        return { rows: matched.map((email) => ({ email })) };
      }

      if (trimmed.startsWith("INSERT INTO hackwarts.teams")) {
        if (simulateConcurrentClientTokenRace) {
          if (concurrentTokenRecord) {
            committedState.idempotency.set(concurrentTokenRecord.client_token, concurrentTokenRecord);
          }
          const err = new Error("duplicate key value violates unique constraint uq_teams_client_token_not_null");
          err.code = "23505";
          err.constraint = "uq_teams_client_token_not_null";
          throw err;
        }
        if (simulateRefCollisionOnce && !refCollideDone) {
          refCollideDone = true;
          const err = new Error("duplicate key value violates unique constraint teams_reference_code_key");
          err.code = "23505";
          err.constraint = "teams_reference_code_key";
          throw err;
        }
        const row = {
          id: `team-uuid-${committedState.teams.length + 1}`,
          reference_code: params[0],
          client_token: params[1],
          team_name: params[2],
          track_id: params[3],
          team_size: params[4],
          status: "submitted",
          submitted_at: "2026-12-15T10:00:00.000Z"
        };
        committedState.teams.push(row);
        return { rows: [row] };
      }

      if (trimmed.startsWith("INSERT INTO hackwarts.participants")) {
        if (simulateConcurrencyEmailRace) {
          const err = new Error("duplicate key value violates unique constraint uq_participants_active_email_lower");
          err.code = "23505";
          err.constraint = "uq_participants_active_email_lower";
          throw err;
        }
        const isLeader = trimmed.includes("is_leader,\n") || params.length === 6;
        const row = isLeader
          ? {
              id: `part-${committedState.participants.length + 1}`,
              team_id: params[0],
              member_position: 1,
              is_leader: true,
              full_name: params[1],
              email: params[2],
              is_active: true
            }
          : {
              id: `part-${committedState.participants.length + 1}`,
              team_id: params[0],
              member_position: params[1],
              is_leader: false,
              full_name: params[2],
              email: params[3],
              is_active: true
            };
        committedState.participants.push(row);
        return { rows: [row] };
      }

      if (trimmed.startsWith("INSERT INTO hackwarts.consent_records")) {
        committedState.consents.push({ team_id: params[0], policy_version: params[1], accepted: true });
        return { rows: [] };
      }

      if (trimmed.startsWith("INSERT INTO hackwarts.registration_status_history")) {
        committedState.history.push({ team_id: params[0], from_status: null, to_status: "submitted" });
        return { rows: [] };
      }

      if (trimmed.startsWith("INSERT INTO hackwarts.registration_idempotency")) {
        const rec = {
          client_token: params[0],
          request_fingerprint: params[1],
          team_id: params[2],
          reference_code: params[3],
          team_name: committedState.teams[committedState.teams.length - 1]?.team_name,
          team_size: committedState.teams[committedState.teams.length - 1]?.team_size,
          status: "submitted",
          submitted_at: "2026-12-15T10:00:00.000Z",
          track_slug: "innovate",
          track_name: "Innovate"
        };
        committedState.idempotency.set(params[0], rec);
        return { rows: [] };
      }

      if (trimmed.startsWith("INSERT INTO hackwarts.email_jobs")) {
        committedState.emailJobs.push({
          idempotency_key: params[0],
          team_id: params[1],
          participant_id: params[2],
          recipient_email: params[3],
          job_type: "registration_confirmation"
        });
        return { rows: [] };
      }

      if (trimmed.startsWith("INSERT INTO hackwarts.contact_messages")) {
        const msgRow = {
          id: `msg-${committedState.contactMessages.length + 1}`,
          status: "received",
          created_at: "2026-12-15T10:05:00.000Z"
        };
        committedState.contactMessages.push(msgRow);
        return { rows: [msgRow] };
      }

      return { rows: [] };
    }),
    release: vi.fn()
  };

  return {
    connect: vi.fn(async () => client),
    query: client.query,
    client,
    committedState,
    executed
  };
}

describe("Phase 3 Reference Generator", () => {
  it("generates CSPRNG references strictly in HW27-XXXXXXXX uppercase alphanumeric format", () => {
    const refs = new Set();
    for (let i = 0; i < 200; i++) {
      const ref = generateRegistrationReference();
      expect(ref).toMatch(/^HW27-[A-Z0-9]{8}$/);
      refs.add(ref);
    }
    expect(refs.size).toBe(200);
  });
});

describe("Phase 3 Public Event & Tracks APIs", () => {
  it("GET /api/event and GET /api/tracks return DB configuration and active tracks", async () => {
    const pool = createMockRegistrationPool();
    const app = createApp(buildConfig(), { pool });

    const evRes = await request(app).get("/api/event");
    expect(evRes.status).toBe(200);
    expect(evRes.body.success).toBe(true);
    expect(evRes.body.event.minTeamSize).toBe(3);
    expect(evRes.body.event.maxTeamSize).toBe(5);
    expect(evRes.body.event.consentPolicyVersion).toBe("1.0");
    expect(evRes.body.event.retentionDaysAfterEvent).toBe(180);

    const trRes = await request(app).get("/api/tracks");
    expect(trRes.status).toBe(200);
    expect(trRes.body.tracks).toHaveLength(2);
    expect(trRes.body.tracks[0].slug).toBe("innovate");
  });

  it("returns HTTP 503 when database pool is unconfigured", async () => {
    const app = createApp(parseEnv({ NODE_ENV: "test", CORS_ORIGINS: "http://localhost:5500", LOG_LEVEL: "silent" }));
    const res = await request(app).get("/api/event");
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
  });
});

describe("Phase 3 Registration Engine (POST /api/registrations)", () => {
  it("creates team, normalized participants, consent 1.0, history, idempotency, and confirmation email job atomically", async () => {
    const pool = createMockRegistrationPool();
    const app = createApp(buildConfig(), { pool });

    const res = await request(app).post("/api/registrations").send(makeValidPayload());

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.idempotent).toBe(false);
    expect(res.body.reference).toMatch(/^HW27-[A-Z0-9]{8}$/);
    expect(res.body.status).toBe("submitted");
    expect(res.body.teamName).toBe("Gryffindor Builders");
    expect(res.body.track).toEqual({ slug: "innovate", name: "Innovate" });

    expect(pool.committedState.teams).toHaveLength(1);
    expect(pool.committedState.participants).toHaveLength(3);
    expect(pool.committedState.participants[0].email).toBe("harry@college.edu");
    expect(pool.committedState.consents[0]).toMatchObject({ policy_version: "1.0", accepted: true });
    expect(pool.committedState.history).toHaveLength(1);
    expect(pool.committedState.emailJobs).toHaveLength(1);
    expect(pool.committedState.emailJobs[0].recipient_email).toBe("harry@college.edu");
    expect(pool.client.release).toHaveBeenCalledTimes(1);
  });

  it("handles reference collisions safely and commits on next generated reference", async () => {
    const pool = createMockRegistrationPool({ simulateRefCollisionOnce: true });
    let count = 0;
    const refGenerator = () => (++count === 1 ? "HW27-COLLIDE1" : "HW27-UNIQUE99");
    const app = createApp(buildConfig(), { pool, registrationOptions: { refGenerator } });

    const res = await request(app).post("/api/registrations").send(makeValidPayload());
    expect(res.status).toBe(201);
    expect(res.body.reference).toBe("HW27-UNIQUE99");
    expect(pool.committedState.teams).toHaveLength(1);
  });

  it("returns original result on repeated idempotent submission and rejects conflicting payload reuse", async () => {
    const pool = createMockRegistrationPool();
    const app = createApp(buildConfig(), { pool });

    const first = await request(app).post("/api/registrations").send(makeValidPayload());
    expect(first.status).toBe(201);

    // Same token + equivalent normalized payload (mixed case email)
    const replay = await request(app)
      .post("/api/registrations")
      .send(makeValidPayload({ email: "harry@college.edu" }));
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent).toBe(true);
    expect(replay.body.reference).toBe(first.body.reference);
    expect(pool.committedState.teams).toHaveLength(1);

    // Conflicting payload with same clientToken
    const conflict = await request(app)
      .post("/api/registrations")
      .send(makeValidPayload({ team: "Different Team Name" }));
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("rejects invalid team sizes, missing consent, same-team duplicates, and invalid tracks", async () => {
    const pool = createMockRegistrationPool();
    const app = createApp(buildConfig(), { pool });

    const badSize = await request(app).post("/api/registrations").send(makeValidPayload({ size: "2" }));
    expect(badSize.status).toBe(400);
    expect(badSize.body.error.code).toBe("VALIDATION_ERROR");

    const noConsent = await request(app).post("/api/registrations").send(makeValidPayload({ consent: false }));
    expect(noConsent.status).toBe(400);

    const sameTeamDup = await request(app)
      .post("/api/registrations")
      .send(makeValidPayload({ m2e: "HARRY@college.edu" }));
    expect(sameTeamDup.status).toBe(400);

    const badTrack = await request(app).post("/api/registrations").send(makeValidPayload({ track: "Slytherin" }));
    expect(badTrack.status).toBe(400);
    expect(badTrack.body.error.code).toBe("INVALID_TRACK");
  });

  it("rejects closed registrations and past deadlines", async () => {
    const closedPool = createMockRegistrationPool({ regOpen: false });
    const appClosed = createApp(buildConfig(), { pool: closedPool });
    const resClosed = await request(appClosed).post("/api/registrations").send(makeValidPayload());
    expect(resClosed.status).toBe(403);
    expect(resClosed.body.error.code).toBe("REGISTRATION_CLOSED");

    const expiredPool = createMockRegistrationPool({ deadline: "2020-01-01T00:00:00Z" });
    const appExp = createApp(buildConfig(), { pool: expiredPool });
    const resExp = await request(appExp).post("/api/registrations").send(makeValidPayload());
    expect(resExp.status).toBe(403);
  });

  it("prevents duplicate active participant emails and handles concurrent unique constraint races safely", async () => {
    const activeDupPool = createMockRegistrationPool({ activeEmails: ["hermione@college.edu"] });
    const app1 = createApp(buildConfig(), { pool: activeDupPool });
    const res1 = await request(app1).post("/api/registrations").send(makeValidPayload());
    expect(res1.status).toBe(409);
    expect(res1.body.error.code).toBe("DUPLICATE_PARTICIPANT_EMAIL");

    const racePool = createMockRegistrationPool({ simulateConcurrencyEmailRace: true });
    const app2 = createApp(buildConfig(), { pool: racePool });
    const res2 = await request(app2).post("/api/registrations").send(makeValidPayload());
    expect(res2.status).toBe(409);
    expect(res2.body.error.code).toBe("DUPLICATE_PARTICIPANT_EMAIL");
    expect(racePool.committedState.teams).toHaveLength(0);
  });

  it("rolls back entire transaction cleanly on mid-transaction DB failure", async () => {
    const failPool = createMockRegistrationPool({ failAtSqlSubstring: "INSERT INTO hackwarts.email_jobs" });
    const app = createApp(buildConfig(), { pool: failPool });

    const res = await request(app).post("/api/registrations").send(makeValidPayload());
    expect(res.status).toBe(500);
    expect(failPool.committedState.teams).toHaveLength(0);
    expect(failPool.committedState.participants).toHaveLength(0);
    expect(failPool.committedState.consents).toHaveLength(0);
    expect(failPool.executed.some((e) => e.sql === "ROLLBACK")).toBe(true);
    expect(failPool.client.release).toHaveBeenCalledTimes(1);
  });
});

describe("Phase 3 Contact Endpoint (POST /api/contact)", () => {
  it("stores valid Owl Post inquiry and rejects invalid payloads", async () => {
    const pool = createMockRegistrationPool();
    const app = createApp(buildConfig(), { pool });

    const ok = await request(app).post("/api/contact").send({
      name: "Minerva",
      email: "minerva@college.edu",
      topic: "Sponsorship Inquiry",
      message: "Interested in Gold tier sponsorship details."
    });
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe("received");
    expect(ok.body.label).toBe("New message");

    const bad = await request(app).post("/api/contact").send({
      name: "M",
      email: "not-an-email",
      topic: "Unknown",
      message: "hi"
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("Concurrency & Idempotency Race Hardening", () => {
  it("acquires transaction advisory lock on clientToken and recovers 23505 client_token race cleanly for equivalent and conflicting requests", async () => {
    // First compute real committed idempotency record by completing an initial registration cleanly
    const seedPool = createMockRegistrationPool();
    const seedApp = createApp(buildConfig(), { pool: seedPool });
    const first = await request(seedApp).post("/api/registrations").send(makeValidPayload());
    expect(first.status).toBe(201);
    expect(seedPool.executed.some((e) => e.sql.includes("pg_advisory_xact_lock"))).toBe(true);

    const committedRecord = seedPool.committedState.idempotency.get("tok-valid-12345678");
    expect(committedRecord).toBeTruthy();

    // Simulate second simultaneous request hitting 23505 uq_teams_client_token_not_null before seeing idempotency row
    const equivalentRacePool = createMockRegistrationPool({
      simulateConcurrentClientTokenRace: true,
      concurrentTokenRecord: committedRecord
    });
    const eqApp = createApp(buildConfig(), { pool: equivalentRacePool });
    const eqRes = await request(eqApp).post("/api/registrations").send(makeValidPayload());
    expect(eqRes.status).toBe(200);
    expect(eqRes.body.idempotent).toBe(true);
    expect(eqRes.body.reference).toBe(first.body.reference);
    expect(equivalentRacePool.executed.some((e) => e.sql === "ROLLBACK")).toBe(true);

    // Conflicting simultaneous payload hitting 23505 returns 409 IDEMPOTENCY_CONFLICT
    const conflictRacePool = createMockRegistrationPool({
      simulateConcurrentClientTokenRace: true,
      concurrentTokenRecord: committedRecord
    });
    const confApp = createApp(buildConfig(), { pool: conflictRacePool });
    const confRes = await request(confApp)
      .post("/api/registrations")
      .send(makeValidPayload({ team: "Different Concurrent Team" }));
    expect(confRes.status).toBe(409);
    expect(confRes.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });
});
