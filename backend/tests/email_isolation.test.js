import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { claimDueEmailJobs } from "../src/repositories/emailJobs.repository.js";
import { createEmailSender, resolveJobDeliveryMode } from "../src/services/email.service.js";
import { createEmailWorker } from "../src/services/emailWorker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "../..");

function makeConfig(overrides = {}) {
  return parseEnv({
    NODE_ENV: "test",
    CORS_ORIGINS: "http://localhost:5000",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgresql://hackwarts_app:pass@pooler.example.com:5432/postgres",
    ADMIN_SESSION_SECRET: "test-session-secret-minimum-32-chars-long!",
    EMAIL_MODE: "mock",
    ...overrides
  });
}

function createIsolationMockHarness({ initialTeamStatus = "under_review" } = {}) {
  const adminId = "11111111-1111-4111-8111-111111111111";
  const adminProfile = {
    id: adminId,
    email: "alice.admin@hackwarts.dev",
    display_name: "Alice Headmaster",
    role: "super_admin",
    is_active: true
  };

  const track = {
    id: "22222222-2222-4222-8222-222222222222",
    slug: "innovate",
    name: "Innovate",
    max_team_size: 4,
    is_active: true
  };

  const team = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    reference_code: "HW27-ISOL0001",
    team_name: "Isolation Guild",
    team_name_normalized: "isolation guild",
    track_id: track.id,
    status: initialTeamStatus,
    team_size: 2,
    created_at: new Date().toISOString()
  };

  const participants = [
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      team_id: team.id,
      full_name: "Neha Sharma",
      email: "neha@college.edu",
      normalized_email: "neha@college.edu",
      phone: "9876543210",
      is_leader: true,
      is_active: true
    }
  ];

  const contacts = [
    {
      id: "30000000-0000-4000-8000-000000000001",
      sender_name: "Rohan Verma",
      sender_email: "rohan@college.edu",
      topic: "General Inquiry",
      message_body: "Where do we check in?",
      status: "received",
      created_at: "2026-12-16T08:00:00.000Z"
    }
  ];

  const emailJobs = [];
  const passes = [];
  const replies = [];
  const auditLogs = [];
  const claimSqlHistory = [];

  async function runQuery(sql, params = []) {
    const q = String(sql).trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT)/i.test(q)) {
      return { rows: [] };
    }

    if (q.includes("FROM hackwarts.admin_profiles") && q.includes("WHERE id = $1")) {
      return { rows: params[0] === adminProfile.id ? [adminProfile] : [] };
    }
    if (q.includes("FROM hackwarts.admin_sessions")) {
      return {
        rows: [
          {
            id: "sess-iso-1",
            admin_id: adminProfile.id,
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
            revoked_at: null,
            idle_timeout_at: new Date(Date.now() + 3600_000).toISOString()
          }
        ]
      };
    }

    if (q.includes("FROM hackwarts.participant_passes pp")) {
      const pass = passes.find((p) => p.participant_id === params[0] && p.team_id === params[1]);
      if (!pass) return { rows: [] };
      return {
        rows: [
          {
            pass_id: pass.id,
            pass_code: pass.pass_code,
            pass_status: pass.status,
            participant_name: "Neha Sharma",
            team_name: team.team_name,
            reference_code: team.reference_code,
            team_status: team.status,
            track_name: track.name,
            event_name: "Hackwarts 2027",
            organizer: "Hackwarts Society",
            venue: "Great Hall",
            timezone: "Asia/Kolkata",
            event_start_at: "2027-02-12T09:00:00+05:30",
            event_end_at: "2027-02-13T18:00:00+05:30"
          }
        ]
      };
    }

    // Event / Track lookup for registration & passes
    if (q.includes("FROM hackwarts.tracks")) {
      return { rows: [track] };
    }
    if (q.includes("FROM hackwarts.event_settings")) {
      return {
        rows: [
          {
            id: 1,
            event_name: "Hackwarts 2027",
            organizer: "Hackwarts Society",
            venue: "Great Hall",
            timezone: "Asia/Kolkata",
            event_start_at: "2027-02-12T09:00:00+05:30",
            event_end_at: "2027-02-13T18:00:00+05:30",
            reg_open: true,
            min_team_size: 3,
            max_team_size: 5,
            reg_deadline_at: "2027-01-30T23:59:00+05:30",
            consent_policy_version: "1.0",
            registrations_open: true,
            max_teams: 200
          }
        ]
      };
    }
    if (
      q.includes("FROM hackwarts.registration_idempotency") ||
      (q.includes("FROM hackwarts.teams") && q.includes("LOWER(team_name)")) ||
      (q.includes("FROM hackwarts.participants") && q.includes("LOWER(email) = ANY"))
    ) {
      return { rows: [] };
    }
    if (q.includes("COUNT(*)") && q.includes("FROM hackwarts.teams")) {
      return { rows: [{ active_count: 1 }] };
    }

    // Team registration inserts
    if (q.includes("INSERT INTO hackwarts.teams")) {
      const inserted = {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab",
        reference_code: params[0],
        team_name: params[1],
        status: "submitted",
        created_at: new Date().toISOString()
      };
      return { rows: [inserted] };
    }
    if (q.includes("INSERT INTO hackwarts.participants")) {
      return {
        rows: [
          {
            id: `p-${Math.random().toString(16).slice(2, 8)}`,
            full_name: params[1],
            email: params[2],
            is_leader: params[6]
          }
        ]
      };
    }
    if (q.includes("INSERT INTO hackwarts.consents") || q.includes("INSERT INTO hackwarts.team_status_history")) {
      return { rows: [{ id: "h-1" }] };
    }
    if (q.includes("INSERT INTO hackwarts.audit_logs")) {
      auditLogs.push({ action: params[1], summary: JSON.parse(params[4] || "{}") });
      return { rows: [] };
    }

    // Admin team lock & status transition
    if (q.includes("FROM hackwarts.teams t") && q.includes("FOR UPDATE")) {
      return { rows: [team] };
    }
    if (q.includes("UPDATE hackwarts.teams SET status = $2")) {
      team.status = params[1];
      return { rows: [] };
    }
    if (q.includes("FROM hackwarts.participants") && q.includes("team_id = $1")) {
      return { rows: participants };
    }
    if (q.includes("INSERT INTO hackwarts.participant_passes")) {
      const p = {
        id: `pass-${passes.length + 1}`,
        pass_code: params[0],
        team_id: params[1],
        participant_id: params[2],
        status: "active"
      };
      passes.push(p);
      return { rows: [p] };
    }
    if (q.includes("UPDATE hackwarts.participant_passes")) {
      return { rows: [] };
    }

    // Contacts & direct reply
    if (q.includes("FROM hackwarts.contact_messages") && q.includes("WHERE id = $1")) {
      const found = contacts.find((c) => c.id === params[0]);
      return { rows: found ? [{ ...found }] : [] };
    }
    if (q.includes("FROM hackwarts.contact_message_replies") && q.includes("client_request_id = $2")) {
      return { rows: [] };
    }
    if (q.includes("FROM hackwarts.contact_message_replies r") && q.includes("ej.status IN ('pending', 'processing')")) {
      return { rows: [] };
    }
    if (q.includes("INSERT INTO hackwarts.contact_message_replies")) {
      const row = {
        id: `reply-${replies.length + 1}`,
        contact_message_id: params[0],
        admin_id: params[1],
        email_job_id: params[2],
        reply_method: "direct_email",
        subject: params[3],
        body: params[4],
        client_request_id: params[5],
        created_at: new Date().toISOString()
      };
      replies.push(row);
      return { rows: [row] };
    }
    if (q.includes("UPDATE hackwarts.contact_messages")) {
      const row = contacts.find((c) => c.id === params[0]);
      if (row) row.status = row.status === "archived" ? "archived" : "replied";
      return { rows: [] };
    }

    // Email jobs INSERT (registration, admin team transition, inquiry_reply)
    if (q.includes("INSERT INTO hackwarts.email_jobs")) {
      const modeMatch = q.match(/VALUES\s*\([^)]*'(mock|resend)'\s*,\s*'(mock|resend)'\)/i);
      let deliveryMode = modeMatch ? modeMatch[2].toLowerCase() : null;
      let provider = modeMatch ? modeMatch[1].toLowerCase() : "mock";
      let teamId = null;
      let participantId = null;
      let jobType = null;
      let email = null;
      let name = null;
      let payload = {};

      if (q.includes("'registration_confirmation'")) {
        jobType = "registration_confirmation";
        teamId = params[1];
        participantId = params[2];
        email = params[3];
        name = params[4];
        payload = JSON.parse(params[5]);
      } else if (q.includes("'inquiry_reply'")) {
        jobType = "inquiry_reply";
        email = params[1];
        name = params[2];
        payload = JSON.parse(params[3]);
        provider = params[4];
        deliveryMode = params[4];
      } else {
        teamId = params[1];
        participantId = params[2];
        jobType = params[3];
        email = params[4];
        name = params[5];
        payload = JSON.parse(params[6]);
      }

      const job = {
        id: `00000000-0000-4000-8000-${String(emailJobs.length + 1).padStart(12, "0")}`,
        idempotency_key: params[0],
        team_id: teamId,
        participant_id: participantId,
        job_type: jobType,
        recipient_email: email,
        recipient_name: name,
        payload,
        status: "pending",
        provider,
        delivery_mode: deliveryMode || "unknown",
        attempts: 0,
        max_attempts: 5,
        next_attempt_at: new Date(Date.now() - 1000).toISOString(),
        last_error: null,
        sent_at: null,
        delivered_at: null,
        created_at: new Date().toISOString()
      };
      emailJobs.push(job);
      return { rows: [job] };
    }

    // Claim due jobs enforcing SQL delivery_mode filter
    if (q.includes("WITH candidate AS")) {
      claimSqlHistory.push(q);
      const allowsResend = q.includes("delivery_mode IN ('resend', 'mock')");
      const onlyMock = q.includes("delivery_mode = 'mock'");

      const claimed = [];
      for (const j of emailJobs) {
        if (!["pending", "failed"].includes(j.status) || j.attempts >= j.max_attempts) continue;
        if (onlyMock && j.delivery_mode !== "mock") continue;
        if (allowsResend && !["mock", "resend"].includes(j.delivery_mode)) continue;
        j.status = "processing";
        j.attempts += 1;
        claimed.push({ ...j });
        if (claimed.length >= (params[0] || 5)) break;
      }
      return { rows: claimed };
    }

    if (q.includes("UPDATE hackwarts.email_jobs") && q.includes("status = 'sent'")) {
      const j = emailJobs.find((item) => item.id === params[0]);
      if (j) {
        j.status = "sent";
        j.provider = params[1];
        j.provider_message_id = params[2];
        j.sent_at = new Date().toISOString();
        j.last_error = null;
      }
      return { rows: j ? [j] : [] };
    }

    if (q.includes("UPDATE hackwarts.email_jobs") && q.includes("attempts = GREATEST(0, attempts - 1)")) {
      const j = emailJobs.find((item) => item.id === params[0]);
      if (j) {
        j.status = "pending";
        j.attempts = Math.max(0, j.attempts - 1);
        j.last_error = params[1];
        j.locked_at = null;
        j.locked_by = null;
      }
      return { rows: j ? [j] : [] };
    }

    if (q.includes("UPDATE hackwarts.email_jobs") && q.includes("SET") && q.includes("last_error = $4")) {
      const j = emailJobs.find((item) => item.id === params[0]);
      if (j) {
        j.status = params[1];
        j.last_error = params[3];
      }
      return { rows: [] };
    }

    if (q.includes("FROM hackwarts.email_jobs") && q.includes("WHERE id = $1") && q.includes("FOR UPDATE")) {
      const j = emailJobs.find((item) => item.id === params[0]);
      return { rows: j ? [{ ...j }] : [] };
    }

    if (q.includes("UPDATE hackwarts.email_jobs") && q.includes("status IN ('failed', 'dead_letter')")) {
      const j = emailJobs.find((item) => item.id === params[0] && ["failed", "dead_letter"].includes(item.status));
      if (j) {
        j.status = "pending";
      }
      return { rows: j ? [j] : [] };
    }

    if (q.includes("FROM hackwarts.teams WHERE id = $1")) {
      return { rows: params[0] === team.id ? [{ status: team.status }] : [] };
    }

    return { rows: [] };
  }

  const pool = {
    query: runQuery,
    connect: async () => ({
      query: runQuery,
      release: () => {}
    })
  };

  const authProvider = {
    getUser: async () => ({ data: { user: { id: adminProfile.id, email: adminProfile.email } }, error: null })
  };

  return { pool, authProvider, state: { team, participants, contacts, emailJobs, passes, replies, auditLogs, claimSqlHistory } };
}

describe("Batch 3B.1 — Mock and Live Email Delivery Isolation (Issue #23)", () => {
  it("reproduces Issue #23 safeguard: Resend sender NEVER calls Resend for mock-originated inquiry_reply jobs", async () => {
    const sendSpy = vi.fn(async () => ({ data: { id: "re_should_never_fire" }, error: null }));
    const liveSender = createEmailSender(
      makeConfig({ EMAIL_MODE: "resend", RESEND_API_KEY: "re_live_fake_1234567890", RESEND_FROM: "owl@hackwarts.dev" }),
      { resendClient: { emails: { send: sendSpy } } }
    );
    const harness = createIsolationMockHarness();

    // Case 1: Persisted delivery_mode='mock' + payload.emailMode='mock'
    const resDbCol = await liveSender.deliverJob(harness.pool, {
      id: "job-mock-reply-1",
      idempotency_key: "inquiry_reply:inq-1:req-1",
      job_type: "inquiry_reply",
      recipient_email: "diya@college.edu",
      recipient_name: "Diya Nair",
      delivery_mode: "mock",
      payload: {
        topic: "General Inquiry",
        subject: "Re: General Inquiry",
        replyBody: "Created under EMAIL_MODE=mock",
        emailMode: "mock"
      }
    });

    // Case 2: Payload-only emailMode='mock' (e.g. unmigrated/legacy mock fixture)
    const resPayloadOnly = await liveSender.deliverJob(harness.pool, {
      id: "job-mock-reply-2",
      idempotency_key: "inquiry_reply:inq-1:req-2",
      job_type: "inquiry_reply",
      recipient_email: "diya@college.edu",
      recipient_name: "Diya Nair",
      payload: {
        topic: "General Inquiry",
        subject: "Re: General Inquiry",
        replyBody: "Payload mock only",
        emailMode: "mock"
      }
    });

    expect(sendSpy).toHaveBeenCalledTimes(0);
    expect(resDbCol.provider).toBe("mock");
    expect(resDbCol.simulated).toBe(true);
    expect(resPayloadOnly.provider).toBe("mock");
    expect(resPayloadOnly.simulated).toBe(true);
  });

  it("enforces complete 5-case delivery isolation matrix across deliverJob, worker cycles, and claim filtering", async () => {
    const sendSpy = vi.fn(async () => ({ data: { id: "re_live_sent_001" }, error: null }));
    const mockCfg = makeConfig({ EMAIL_MODE: "mock" });
    const liveCfg = makeConfig({
      EMAIL_MODE: "resend",
      RESEND_API_KEY: "re_live_fake_1234567890",
      RESEND_FROM: "owl@hackwarts.dev"
    });

    const mockSender = createEmailSender(mockCfg);
    const liveSender = createEmailSender(liveCfg, { resendClient: { emails: { send: sendSpy } } });

    const harness = createIsolationMockHarness({ initialTeamStatus: "approved" });
    harness.state.passes.push({
      id: "pass-1",
      pass_code: "HWP27-ISOPASS1",
      team_id: harness.state.team.id,
      participant_id: harness.state.participants[0].id,
      status: "active"
    });

    // 1) MOCK JOB + MOCK WORKER -> simulated cleanly, 0 Resend calls
    const mockRegRes = await mockSender.deliverJob(harness.pool, {
      id: "j-1",
      idempotency_key: "reg:1",
      team_id: harness.state.team.id,
      job_type: "registration_confirmation",
      recipient_email: "neha@college.edu",
      recipient_name: "Neha Sharma",
      delivery_mode: "mock",
      payload: { referenceCode: "HW27-ISOL0001", teamName: "Isolation Guild", trackName: "Innovate", emailMode: "mock" }
    });
    expect(mockRegRes.provider).toBe("mock");
    expect(mockRegRes.simulated).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(0);

    // 2) MOCK JOB + LIVE WORKER across ALL job types -> 0 Resend calls, simulated as mock
    for (const [idx, jobSpec] of [
      {
        job_type: "registration_confirmation",
        payload: { referenceCode: "HW27-ISOL0001", teamName: "Isolation Guild", trackName: "Innovate", emailMode: "mock" }
      },
      {
        job_type: "shortlisting_notification",
        payload: { referenceCode: "HW27-ISOL0001", teamName: "Isolation Guild", trackName: "Innovate", emailMode: "mock" }
      },
      {
        job_type: "approval_notification",
        payload: { referenceCode: "HW27-ISOL0001", teamName: "Isolation Guild", trackName: "Innovate", emailMode: "mock" }
      },
      {
        job_type: "participant_pass",
        participant_id: harness.state.participants[0].id,
        payload: {
          referenceCode: "HW27-ISOL0001",
          teamName: "Isolation Guild",
          trackName: "Innovate",
          passCode: "HWP27-ISOPASS1",
          emailMode: "mock"
        }
      },
      {
        job_type: "inquiry_reply",
        payload: { topic: "Logistics", subject: "Re: Hall", replyBody: "Gate 2.", emailMode: "mock" }
      }
    ].entries()) {
      const out = await liveSender.deliverJob(harness.pool, {
        id: `j-live-mock-${idx}`,
        idempotency_key: `key-live-mock-${idx}`,
        team_id: harness.state.team.id,
        recipient_email: "neha@college.edu",
        recipient_name: "Neha Sharma",
        delivery_mode: "mock",
        ...jobSpec
      });
      expect(out.provider).toBe("mock");
      expect(out.simulated).toBe(true);
    }
    expect(sendSpy).toHaveBeenCalledTimes(0);

    // 3) LIVE JOB + MOCK WORKER -> rejected cleanly as DELIVERY_MODE_MISMATCH, NOT marked sent/delivered, preserved pending
    await expect(
      mockSender.deliverJob(harness.pool, {
        id: "j-live-under-mock",
        idempotency_key: "key-live-under-mock",
        job_type: "inquiry_reply",
        recipient_email: "rohan@college.edu",
        recipient_name: "Rohan Verma",
        delivery_mode: "resend",
        payload: { topic: "Logistics", subject: "Re: Gate", replyBody: "Real live reply", emailMode: "resend" }
      })
    ).rejects.toMatchObject({
      code: "DELIVERY_MODE_MISMATCH",
      deferModeMismatch: true,
      nonRetriable: true
    });

    // Also verify worker.runCycle() preserves live job as 'pending' without attempting mock simulation
    harness.state.emailJobs.push({
      id: "ej-live-preserved",
      idempotency_key: "inquiry_reply:preserve:1",
      job_type: "inquiry_reply",
      recipient_email: "rohan@college.edu",
      recipient_name: "Rohan Verma",
      delivery_mode: "resend",
      provider: "resend",
      payload: { contactMessageId: harness.state.contacts[0].id, subject: "Live", replyBody: "Body", emailMode: "resend" },
      status: "pending",
      attempts: 0,
      max_attempts: 5
    });

    // SQL claim filtering under EMAIL_MODE=mock excludes delivery_mode='resend' & 'unknown'
    const claimedMock = await claimDueEmailJobs(harness.pool, { workerId: "w-mock", workerMode: "mock" });
    expect(claimedMock.length).toBe(0);
    expect(harness.state.claimSqlHistory.at(-1)).toContain("delivery_mode = 'mock'");
    expect(harness.state.emailJobs[0].status).toBe("pending");

    // 4) LIVE JOB + LIVE WORKER -> dispatches via Resend exactly once with idempotencyKey
    const liveOut = await liveSender.deliverJob(harness.pool, harness.state.emailJobs[0]);
    expect(liveOut).toEqual({
      provider: "resend",
      providerMessageId: "re_live_sent_001",
      simulated: false
    });
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // Missing Resend client on live job NEVER falls back to mock simulation
    const noKeySender = createEmailSender({ emailMode: "resend", resendApiKey: "", resendFrom: "owl@hackwarts.dev" });
    await expect(noKeySender.deliverJob(harness.pool, harness.state.emailJobs[0])).rejects.toThrow(/not configured/i);

    // 5) LEGACY / UNKNOWN MODE JOB -> never automatically dispatched, 0 Resend calls, claim query skips 'unknown'
    expect(resolveJobDeliveryMode({ delivery_mode: "unknown" })).toBe("unknown");
    expect(resolveJobDeliveryMode({ payload: { emailMode: "resend" } })).toBe("unknown");
    expect(resolveJobDeliveryMode({})).toBe("unknown");

    for (const legacyJob of [
      { id: "leg-1", delivery_mode: "unknown", payload: {} },
      { id: "leg-2", payload: { emailMode: "resend" } }, // tampered/unverified JSON payload without delivery_mode='resend'
      { id: "leg-3", payload: {} }
    ]) {
      await expect(
        liveSender.deliverJob(harness.pool, {
          ...legacyJob,
          idempotency_key: `idem-${legacyJob.id}`,
          job_type: "registration_confirmation",
          recipient_email: "legacy@college.edu",
          recipient_name: "Legacy User"
        })
      ).rejects.toMatchObject({
        code: "UNKNOWN_DELIVERY_MODE",
        nonRetriable: true
      });
    }
    expect(sendSpy).toHaveBeenCalledTimes(1); // still 1 (zero new calls)

    // Verify claim query in live worker mode allows ('resend', 'mock') and excludes 'unknown'
    harness.state.emailJobs.push({
      id: "ej-unknown-legacy",
      idempotency_key: "legacy:1",
      job_type: "registration_confirmation",
      recipient_email: "legacy@college.edu",
      recipient_name: "Legacy User",
      delivery_mode: "unknown",
      provider: "mock",
      payload: {},
      status: "pending",
      attempts: 0,
      max_attempts: 5
    });
    const claimedLive = await claimDueEmailJobs(harness.pool, { workerId: "w-live", workerMode: "resend" });
    expect(harness.state.claimSqlHistory.at(-1)).toContain("delivery_mode IN ('resend', 'mock')");
    expect(claimedLive.find((j) => j.id === "ej-unknown-legacy")).toBeUndefined();
    expect(harness.state.emailJobs.find((j) => j.id === "ej-unknown-legacy").status).toBe("pending");
  });

  it("persists delivery_mode at creation across Registration, Admin approval, and Owl Post reply, and isolates across restart + manual retry", async () => {
    const harness = createIsolationMockHarness({ initialTeamStatus: "submitted" });

    // Start app under EMAIL_MODE=mock, EMAIL_WORKER_ENABLED=false
    const mockApp = createApp(
      makeConfig({ EMAIL_MODE: "mock", EMAIL_WORKER_ENABLED: false }),
      { pool: harness.pool, authProvider: harness.authProvider }
    );

    // 1. Registration confirmation queued under EMAIL_MODE=mock
    const regRes = await request(mockApp).post("/api/registrations").send({
      name: "Neha Sharma",
      email: "neha.mock@college.edu",
      college: "IPEC, Ghaziabad",
      course: "B.Tech CSE",
      year: "3rd Year",
      track: "Innovate",
      team: "Phoenix Mock",
      size: "3",
      m2n: "Aryan Singh",
      m2e: "aryan.mock@college.edu",
      m3n: "Rohan Verma",
      m3e: "rohan.mock@college.edu",
      consent: "on",
      clientToken: "tok-iso-mock-1234"
    });
    expect(regRes.status).toBe(201);

    // 2. Admin team shortlisting, approval & participant pass queued under EMAIL_MODE=mock
    const shortlistRes = await request(mockApp)
      .post(`/api/admin/teams/${harness.state.team.id}/status`)
      .set("Authorization", "Bearer tok")
      .send({ status: "shortlisted", confirmed: true, reason: "Shortlisted" });
    expect(shortlistRes.status).toBe(200);

    const approveRes = await request(mockApp)
      .post(`/api/admin/teams/${harness.state.team.id}/status`)
      .set("Authorization", "Bearer tok")
      .send({ status: "approved", confirmed: true, reason: "Selected" });
    expect(approveRes.status).toBe(200);

    // 3. Owl Post direct inquiry reply queued under EMAIL_MODE=mock
    const replyRes = await request(mockApp)
      .post(`/api/admin/contact-messages/${harness.state.contacts[0].id}/reply`)
      .set("Authorization", "Bearer tok")
      .send({
        subject: "Re: Check-in Details",
        message: "Queued while EMAIL_MODE=mock and worker disabled.",
        clientRequestId: "iso-req-0001"
      });
    expect(replyRes.status).toBe(202);
    expect(replyRes.body.reply.delivery_mode).toBe("mock");

    // All queued jobs carry authoritative delivery_mode='mock'
    expect(harness.state.emailJobs.length).toBe(5); // registration + shortlisting + approval + participant_pass + inquiry_reply
    for (const job of harness.state.emailJobs) {
      expect(job.status).toBe("pending");
      expect(job.delivery_mode).toBe("mock");
      expect(job.payload.emailMode).toBe("mock");
    }

    // Simulated restart: switch worker & server to EMAIL_MODE=resend + fake Resend provider
    const sendSpy = vi.fn(async () => ({ data: { id: "re_forbidden" }, error: null }));
    const liveCfg = makeConfig({
      EMAIL_MODE: "resend",
      EMAIL_WORKER_ENABLED: true,
      RESEND_API_KEY: "re_live_fake_1234567890",
      RESEND_FROM: "owl@hackwarts.dev"
    });
    const liveSender = createEmailSender(liveCfg, { resendClient: { emails: { send: sendSpy } } });
    const liveWorker = createEmailWorker({
      getPool: () => harness.pool,
      emailSender: liveSender,
      config: liveCfg
    });

    const cycle = await liveWorker.runCycle();
    expect(cycle).toEqual({ processed: 5, sent: 5 });
    expect(sendSpy).toHaveBeenCalledTimes(0); // CRITICAL: Zero live provider calls!
    for (const job of harness.state.emailJobs) {
      expect(job.status).toBe("sent");
      expect(job.provider).toBe("mock");
      expect(job.delivery_mode).toBe("mock");
    }

    // Manual retry on a failed mock job while server is now in EMAIL_MODE=resend preserves delivery_mode='mock'
    const failedMockJob = harness.state.emailJobs.find((j) => j.job_type === "inquiry_reply");
    failedMockJob.status = "failed";
    failedMockJob.attempts = 1;

    const liveApp = createApp(liveCfg, { pool: harness.pool, authProvider: harness.authProvider });
    const retryRes = await request(liveApp)
      .post(`/api/admin/email-jobs/${failedMockJob.id}/retry`)
      .set("Authorization", "Bearer tok")
      .send({});
    expect(retryRes.status).toBe(200);
    expect(failedMockJob.delivery_mode).toBe("mock");

    const retryCycle = await liveWorker.runCycle();
    expect(retryCycle).toEqual({ processed: 1, sent: 1 });
    expect(sendSpy).toHaveBeenCalledTimes(0);
    expect(failedMockJob.provider).toBe("mock");
    await liveWorker.stop();
  });

  it("defers a mismatched live job safely when worker runs under EMAIL_MODE=mock without exhausting attempts or marking sent", async () => {
    const harness = createIsolationMockHarness();
    // Simulate a live job forced into a mock worker cycle (bypassing SQL filter)
    const misclaimedLiveJob = {
      id: "ej-force-mismatch",
      idempotency_key: "inquiry_reply:mismatch:1",
      job_type: "inquiry_reply",
      recipient_email: "rohan@college.edu",
      recipient_name: "Rohan Verma",
      delivery_mode: "resend",
      provider: "resend",
      payload: {
        contactMessageId: harness.state.contacts[0].id,
        topic: "General Inquiry",
        subject: "Live Reply",
        replyBody: "Important live response",
        emailMode: "resend"
      },
      status: "processing",
      attempts: 1,
      max_attempts: 5
    };
    harness.state.emailJobs.push(misclaimedLiveJob);

    const mockPool = {
      query: harness.pool.query,
      connect: async () => ({
        query: async (sql, params) => {
          if (String(sql).includes("WITH candidate AS")) {
            return { rows: [{ ...misclaimedLiveJob }] };
          }
          return harness.pool.query(sql, params);
        },
        release: () => {}
      })
    };

    const mockCfg = makeConfig({ EMAIL_MODE: "mock" });
    const worker = createEmailWorker({
      getPool: () => mockPool,
      emailSender: createEmailSender(mockCfg),
      config: mockCfg
    });

    const res = await worker.runCycle();
    expect(res).toEqual({ processed: 1, sent: 0 });
    expect(misclaimedLiveJob.status).toBe("pending");
    expect(misclaimedLiveJob.attempts).toBe(0);
    expect(misclaimedLiveJob.last_error).toMatch(/EMAIL_MODE=mock/i);
    expect(harness.state.contacts[0].status).toBe("received"); // NOT falsely marked replied
    await worker.stop();
  });

  it("defines server-side delivery_mode column and least-privilege constraints in migration 008", () => {
    const sqlPath = path.join(
      PROJECT_ROOT,
      "backend",
      "src",
      "database",
      "migrations",
      "008_owl_post_direct_replies.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS delivery_mode TEXT NOT NULL DEFAULT 'unknown'/i);
    expect(sql).toMatch(/CHECK\s*\(delivery_mode IN \('mock',\s*'resend',\s*'unknown'\)\)/i);
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS idx_email_jobs_mode_poll/i);
  });
});
