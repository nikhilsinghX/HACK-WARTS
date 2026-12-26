import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { buildEmailJobTimeline, evaluateEmailRetryEligibility } from "../src/services/admin.service.js";

function makeConfig(overrides = {}) {
  return parseEnv({
    NODE_ENV: "test",
    CORS_ORIGINS: "http://localhost:5000",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgresql://hackwarts_app:supersecret@pooler.example.com:5432/postgres",
    ADMIN_SESSION_SECRET: "test-session-secret-minimum-32-chars-long!",
    EMAIL_MODE: "mock",
    EMAIL_WORKER_ENABLED: "false",
    RESEND_API_KEY: "re_secret_should_never_leak_123456",
    RESEND_FROM: "owl@hackwarts.dev",
    ...overrides
  });
}

function createBatch4BHarness() {
  const adminProfile = {
    id: "11111111-1111-4111-8111-111111111111",
    email: "alice.admin@hackwarts.dev",
    display_name: "Alice Headmaster",
    role: "super_admin",
    is_active: true
  };

  const baseTs = Date.UTC(2026, 11, 21, 5, 0, 0);
  const teams = {
    "t-approved": { id: "t-approved", reference_code: "HW27-APPR01", team_name: "Phoenix", status: "approved", track_name: "Innovate" },
    "t-cancelled": { id: "t-cancelled", reference_code: "HW27-CANC02", team_name: "Cancelled Guild", status: "cancelled", track_name: "Create" }
  };
  const passes = {
    "p-active": {
      pass_id: "pass-active-1",
      pass_code: "HWP27-ACTIVE01",
      pass_status: "active",
      participant_id: "p-active",
      team_id: "t-approved",
      participant_name: "Neha Sharma",
      team_name: "Phoenix",
      reference_code: "HW27-APPR01",
      team_status: "approved",
      track_name: "Innovate",
      event_name: "Hackwarts",
      organizer: "HackSphere",
      venue: "Great Hall",
      timezone: "Asia/Kolkata",
      event_start_at: "2027-02-13T09:00:00+05:30",
      event_end_at: "2027-02-14T09:00:00+05:30"
    },
    "p-inv": {
      pass_id: "pass-inv-2",
      pass_code: "HWP27-INV0002",
      pass_status: "invalidated",
      participant_id: "p-inv",
      team_id: "t-cancelled",
      participant_name: "Rohan Verma",
      team_name: "Cancelled Guild",
      reference_code: "HW27-CANC02",
      team_status: "cancelled",
      track_name: "Create",
      event_name: "Hackwarts",
      organizer: "HackSphere",
      venue: "Great Hall",
      timezone: "Asia/Kolkata",
      event_start_at: "2027-02-13T09:00:00+05:30",
      event_end_at: "2027-02-14T09:00:00+05:30"
    }
  };

  const jobs = [
    {
      id: "10000000-0000-4000-8000-000000000001",
      idempotency_key: "inq:1",
      team_id: null,
      participant_id: null,
      job_type: "inquiry_reply",
      recipient_email: "diya@college.edu",
      recipient_name: "Diya <script>alert(1)</script>",
      payload: {
        contactMessageId: "c-1",
        topic: "Logistics",
        subject: "Re: Hackwarts — Logistics",
        replyBody: "Hello! Bring your <b>laptop</b> & college ID.",
        emailMode: "mock"
      },
      status: "failed",
      attempts: 2,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs + 120_000).toISOString(),
      locked_at: null,
      provider: "mock",
      delivery_mode: "mock",
      provider_message_id: null,
      last_error: "Simulated 429 rate limit postgresql://user:secret@host/db re_secret_token",
      sent_at: null,
      delivered_at: null,
      created_at: new Date(baseTs).toISOString(),
      updated_at: new Date(baseTs + 5000).toISOString()
    },
    {
      id: "10000000-0000-4000-8000-000000000002",
      idempotency_key: "reg:1",
      team_id: "t-approved",
      participant_id: "p-active",
      job_type: "registration_confirmation",
      recipient_email: "neha@college.edu",
      recipient_name: "Neha Sharma",
      payload: { referenceCode: "HW27-APPR01", teamName: "Phoenix", trackName: "Innovate", emailMode: "mock" },
      status: "pending",
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs).toISOString(),
      locked_at: null,
      provider: "mock",
      delivery_mode: "mock",
      provider_message_id: null,
      last_error: null,
      sent_at: null,
      delivered_at: null,
      created_at: new Date(baseTs - 1000).toISOString(),
      updated_at: new Date(baseTs - 1000).toISOString()
    },
    {
      id: "10000000-0000-4000-8000-000000000003",
      idempotency_key: "pass:active",
      team_id: "t-approved",
      participant_id: "p-active",
      job_type: "participant_pass",
      recipient_email: "neha@college.edu",
      recipient_name: "Neha Sharma",
      payload: { referenceCode: "HW27-APPR01", teamName: "Phoenix", trackName: "Innovate", passCode: "HWP27-ACTIVE01" },
      status: "sent",
      attempts: 1,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs - 2000).toISOString(),
      locked_at: null,
      provider: "mock",
      delivery_mode: "mock",
      provider_message_id: "mock_pass_3",
      last_error: null,
      sent_at: new Date(baseTs - 1500).toISOString(),
      delivered_at: null,
      created_at: new Date(baseTs - 2000).toISOString(),
      updated_at: new Date(baseTs - 1500).toISOString()
    },
    {
      id: "10000000-0000-4000-8000-000000000004",
      idempotency_key: "pass:inv",
      team_id: "t-cancelled",
      participant_id: "p-inv",
      job_type: "participant_pass",
      recipient_email: "rohan@college.edu",
      recipient_name: "Rohan Verma",
      payload: { referenceCode: "HW27-CANC02", teamName: "Cancelled Guild", trackName: "Create", passCode: "HWP27-INV0002" },
      status: "dead_letter",
      attempts: 5,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs - 3000).toISOString(),
      locked_at: null,
      provider: "resend",
      delivery_mode: "resend",
      provider_message_id: null,
      last_error: "Participant pass is missing or invalidated",
      sent_at: null,
      delivered_at: null,
      created_at: new Date(baseTs - 3000).toISOString(),
      updated_at: new Date(baseTs - 2500).toISOString()
    },
    {
      id: "10000000-0000-4000-8000-000000000005",
      idempotency_key: "legacy:unk",
      team_id: null,
      participant_id: null,
      job_type: "shortlisting_notification",
      recipient_email: "legacy@college.edu",
      recipient_name: "Legacy Student",
      payload: {},
      status: "failed",
      attempts: 1,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs - 4000).toISOString(),
      locked_at: null,
      provider: "mock",
      delivery_mode: "unknown",
      provider_message_id: null,
      last_error: "Historical failure",
      sent_at: null,
      delivered_at: null,
      created_at: new Date(baseTs - 4000).toISOString(),
      updated_at: new Date(baseTs - 3800).toISOString()
    }
  ];

  const auditLogs = [];
  const mutations = [];

  const query = async (sql, params = []) => {
    const s = String(sql).trim();
    if (/^(BEGIN|COMMIT|ROLLBACK)/i.test(s)) return { rows: [] };
    if (/^(INSERT|UPDATE|DELETE)/i.test(s)) mutations.push(s);

    if (s.includes("FROM hackwarts.admin_profiles")) {
      return { rows: params[0] === adminProfile.id ? [adminProfile] : [] };
    }

    if (s.includes("FROM hackwarts.email_jobs j") && s.includes("WHERE j.id = $1")) {
      const hit = jobs.find((j) => j.id === params[0]);
      if (!hit) return { rows: [] };
      const t = hit.team_id ? teams[hit.team_id] : null;
      return {
        rows: [
          {
            ...hit,
            reference_code: t?.reference_code || null,
            team_name: t?.team_name || null,
            team_status: t?.status || null
          }
        ]
      };
    }

    if (s.includes("FROM hackwarts.email_jobs") && s.includes("WHERE id = $1") && s.includes("FOR UPDATE")) {
      const hit = jobs.find((j) => j.id === params[0]);
      return { rows: hit ? [{ ...hit }] : [] };
    }

    if (s.includes("UPDATE hackwarts.email_jobs") && s.includes("status = 'pending'")) {
      const hit = jobs.find((j) => j.id === params[0] && (j.status === "failed" || j.status === "dead_letter"));
      if (!hit) return { rows: [] };
      hit.status = "pending";
      return { rows: [{ ...hit }] };
    }

    if (s.includes("FROM hackwarts.participant_passes pp")) {
      const p = passes[params[0]];
      return { rows: p && p.team_id === params[1] ? [p] : [] };
    }

    if (s.includes("FROM hackwarts.audit_logs l")) {
      return {
        rows: auditLogs
          .filter((a) => a.targetId === params[0] || a.summary?.emailJobId === params[0])
          .map((a) => ({ action: a.action, created_at: a.created_at, actor_name: adminProfile.display_name }))
      };
    }

    if (s.includes("INSERT INTO hackwarts.audit_logs")) {
      auditLogs.push({
        actorAdminId: params[0],
        action: params[1],
        targetType: params[2],
        targetId: params[3],
        summary: JSON.parse(params[4] || "{}"),
        created_at: new Date().toISOString()
      });
      return { rows: [] };
    }

    if (s.includes("FROM hackwarts.email_jobs") && s.includes("AS simulated_jobs")) {
      return {
        rows: [
          {
            total: jobs.length,
            pending: jobs.filter((j) => j.status === "pending").length,
            processing: jobs.filter((j) => j.status === "processing").length,
            sent: jobs.filter((j) => j.status === "sent").length,
            delivered: jobs.filter((j) => j.status === "delivered").length,
            failed: jobs.filter((j) => j.status === "failed").length,
            dead_letter: jobs.filter((j) => j.status === "dead_letter").length,
            simulated_jobs: jobs.filter((j) => j.delivery_mode === "mock" && (j.status === "sent" || j.status === "delivered")).length,
            mock_mode_jobs: jobs.filter((j) => j.delivery_mode === "mock").length,
            live_provider_accepted: jobs.filter((j) => j.delivery_mode === "resend" && (j.status === "sent" || j.status === "delivered")).length,
            unknown_mode_jobs: jobs.filter((j) => j.delivery_mode === "unknown").length
          }
        ]
      };
    }

    if (s.includes("AS filtered_total") || (s.includes("FROM hackwarts.email_jobs j") && s.includes("ORDER BY j.created_at DESC, j.id DESC"))) {
      let filtered = [...jobs].map((j) => ({
        ...j,
        reference_code: j.team_id ? teams[j.team_id]?.reference_code || null : null,
        team_name: j.team_id ? teams[j.team_id]?.team_name || null : null
      }));
      const likeMatch = s.match(/j\.recipient_email ILIKE \$(\d+)/);
      const anyMatch = s.match(/j\.job_type = ANY\(\$(\d+)::text\[\]\)/);
      if (likeMatch) {
        const rawLike = String(params[Number(likeMatch[1]) - 1]);
        const qVal = rawLike.slice(1, -1).replace(/\\([%_\\])/g, "$1").toLowerCase();
        const labelSet = anyMatch ? new Set(params[Number(anyMatch[1]) - 1]) : new Set();
        filtered = filtered.filter((j) =>
          labelSet.has(j.job_type) ||
          [j.recipient_email, j.recipient_name || "", j.reference_code || "", j.job_type, j.id]
            .some((f) => String(f).toLowerCase().includes(qVal))
        );
      }
      if (s.includes("AS filtered_total")) return { rows: [{ filtered_total: filtered.length }] };
      return { rows: filtered };
    }

    return { rows: [] };
  };

  return {
    pool: { query, connect: async () => ({ query, release: () => {} }) },
    authProvider: { getUser: async () => ({ data: { user: { id: adminProfile.id, email: adminProfile.email } }, error: null }) },
    jobs,
    auditLogs,
    mutations
  };
}

describe("Batch 4B — Email Job Details, Safe Preview, Diagnostics, Human Search & Retry Controls", () => {
  it("enforces auth, UUID validation, 404s, read-only preview rendering, XSS escaping, and secret redaction", async () => {
    const h = createBatch4BHarness();
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });

    const unauth = await request(app).get(`/api/admin/email-jobs/${h.jobs[0].id}`);
    expect(unauth.status).toBe(401);

    const badId = await request(app).get("/api/admin/email-jobs/not-a-uuid").set("Authorization", "Bearer tok");
    expect(badId.status).toBe(400);
    expect(badId.body.error.code).toBe("VALIDATION_ERROR");

    const missing = await request(app)
      .get("/api/admin/email-jobs/99999999-9999-4999-8999-999999999999")
      .set("Authorization", "Bearer tok");
    expect(missing.status).toBe(404);

    // Authoritative Owl Post reply detail + HTML/text XSS escaping + error redaction
    const inqRes = await request(app).get(`/api/admin/email-jobs/${h.jobs[0].id}`).set("Authorization", "Bearer tok");
    expect(inqRes.status).toBe(200);
    expect(inqRes.body.preview.available).toBe(true);
    expect(inqRes.body.preview.accuracy).toBe("authoritative");
    expect(inqRes.body.preview.isHtmlSupported).toBe(true);
    expect(inqRes.body.preview.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(inqRes.body.preview.html).not.toContain("<script>");
    expect(inqRes.body.preview.html).toContain("&lt;b&gt;laptop&lt;/b&gt;");
    expect(inqRes.body.diagnostics.code).toBe("RATE_LIMITED");
    expect(inqRes.body.diagnostics.sanitizedError).not.toContain("postgresql://");
    expect(inqRes.body.diagnostics.sanitizedError).not.toContain("re_secret_token");
    expect(JSON.stringify(inqRes.body)).not.toContain("re_secret_should_never_leak");

    // Reconstructed preview for registration_confirmation
    const regRes = await request(app).get(`/api/admin/email-jobs/${h.jobs[1].id}`).set("Authorization", "Bearer tok");
    expect(regRes.status).toBe(200);
    expect(regRes.body.preview.accuracy).toBe("reconstructed");
    expect(regRes.body.preview.accuracyNote).toMatch(/Reconstructed preview/i);

    // Active vs Invalidated Participant Entry Pass attachment restrictions
    const activePass = await request(app).get(`/api/admin/email-jobs/${h.jobs[2].id}`).set("Authorization", "Bearer tok");
    expect(activePass.body.attachment.applicable).toBe(true);
    expect(activePass.body.attachment.downloadable).toBe(true);
    expect(activePass.body.attachment.downloadUrl).toBe("/api/admin/passes/pass-active-1/pdf");

    const invPass = await request(app).get(`/api/admin/email-jobs/${h.jobs[3].id}`).set("Authorization", "Bearer tok");
    expect(invPass.body.attachment.applicable).toBe(true);
    expect(invPass.body.attachment.downloadable).toBe(false);
    expect(invPass.body.attachment.downloadUrl).toBeNull();
    expect(invPass.body.retryEligibility.eligible).toBe(false);
    expect(invPass.body.retryEligibility.code).toBe("PASS_INVALIDATED");

    // Unavailable historical preview when payload lacks context
    const legRes = await request(app).get(`/api/admin/email-jobs/${h.jobs[4].id}`).set("Authorization", "Bearer tok");
    expect(legRes.body.preview.available).toBe(false);
    expect(legRes.body.preview.accuracy).toBe("unavailable");
    expect(legRes.body.retryEligibility.eligible).toBe(false);
    expect(legRes.body.retryEligibility.code).toBe("UNKNOWN_DELIVERY_MODE");

    // Read-only detail endpoints must perform ZERO DB mutations
    expect(h.mutations).toHaveLength(0);
  });

  it("enforces retry safety rules (blocks pending, sent, unknown-mode, invalidated pass, concurrent retry; preserves mock mode)", async () => {
    const h = createBatch4BHarness();
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });

    // Unauthorized retry
    const unauth = await request(app).post(`/api/admin/email-jobs/${h.jobs[0].id}/retry`);
    expect(unauth.status).toBe(401);

    // Invalid UUID
    const badId = await request(app).post("/api/admin/email-jobs/bad-id/retry").set("Authorization", "Bearer tok");
    expect(badId.status).toBe(400);

    // Pending & Sent jobs rejected
    const pend = await request(app).post(`/api/admin/email-jobs/${h.jobs[1].id}/retry`).set("Authorization", "Bearer tok");
    expect(pend.status).toBe(409);
    const sent = await request(app).post(`/api/admin/email-jobs/${h.jobs[2].id}/retry`).set("Authorization", "Bearer tok");
    expect(sent.status).toBe(409);

    // Invalidated pass dead-letter job blocked
    const invPassRetry = await request(app).post(`/api/admin/email-jobs/${h.jobs[3].id}/retry`).set("Authorization", "Bearer tok");
    expect(invPassRetry.status).toBe(409);
    expect(invPassRetry.body.error.code).toBe("PASS_INVALIDATED_RETRY_BLOCKED");

    // Unknown historical mode job blocked
    const unkRetry = await request(app).post(`/api/admin/email-jobs/${h.jobs[4].id}/retry`).set("Authorization", "Bearer tok");
    expect(unkRetry.status).toBe(409);
    expect(unkRetry.body.error.code).toBe("UNKNOWN_DELIVERY_MODE_RETRY_BLOCKED");

    // Eligible failed mock job succeeds, preserves delivery_mode='mock', logs audit, and rejects concurrent 2nd click
    const okRetry = await request(app).post(`/api/admin/email-jobs/${h.jobs[0].id}/retry`).set("Authorization", "Bearer tok");
    expect(okRetry.status).toBe(200);
    expect(h.jobs[0].status).toBe("pending");
    expect(h.jobs[0].delivery_mode).toBe("mock");
    expect(h.auditLogs.some((a) => a.action === "inquiry_reply.retried")).toBe(true);

    const dupRetry = await request(app).post(`/api/admin/email-jobs/${h.jobs[0].id}/retry`).set("Authorization", "Bearer tok");
    expect(dupRetry.status).toBe(409);
  });

  it("supports human-readable job type search (Issue #28) and separates mock-mode totals from simulated success (Issue #29)", async () => {
    const h = createBatch4BHarness();
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });

    // Searching "Owl Post Reply" and partial "owl post" both find inquiry_reply
    const byLabel = await request(app)
      .get(`/api/admin/email-jobs?q=${encodeURIComponent("Owl Post Reply")}`)
      .set("Authorization", "Bearer tok");
    expect(byLabel.status).toBe(200);
    expect(byLabel.body.jobs).toHaveLength(1);
    expect(byLabel.body.jobs[0].job_type).toBe("inquiry_reply");

    const byPartial = await request(app)
      .get(`/api/admin/email-jobs?q=${encodeURIComponent("entry pass")}`)
      .set("Authorization", "Bearer tok");
    expect(byPartial.status).toBe(200);
    expect(byPartial.body.jobs).toHaveLength(2);
    expect(byPartial.body.jobs.every((j) => j.job_type === "participant_pass")).toBe(true);

    // Internal identifier still works
    const byKey = await request(app).get("/api/admin/email-jobs?q=inquiry_reply").set("Authorization", "Bearer tok");
    expect(byKey.body.jobs).toHaveLength(1);

    // Issue #29: 3 mock jobs exist (1 failed, 1 pending, 1 sent), so simulatedJobs === 1 and mockModeJobs === 3
    expect(byLabel.body.counts.simulatedJobs).toBe(1);
    expect(byLabel.body.counts.mockModeJobs).toBe(3);
    expect(byLabel.body.counts.unknownModeJobs).toBe(1);
  });

  it("enforces Issue #31 exhausted retry eligibility across evaluateEmailRetryEligibility, details API, and POST retry", async () => {
    // 1. Direct reproduction from Issue #31
    expect(
      evaluateEmailRetryEligibility({
        status: "dead_letter",
        attempts: 5,
        max_attempts: 5,
        job_type: "inquiry_reply",
        delivery_mode: "mock"
      })
    ).toEqual({
      eligible: false,
      code: "MAX_ATTEMPTS_REACHED",
      reason:
        "Maximum delivery attempts reached. This email cannot be retried automatically or manually under the current retry policy."
    });

    // 2. Failed job with 4/5 attempts remains eligible; 5/5 and 6/5 are rejected
    expect(
      evaluateEmailRetryEligibility({
        status: "failed",
        attempts: 4,
        max_attempts: 5,
        job_type: "inquiry_reply",
        delivery_mode: "mock"
      })
    ).toEqual({ eligible: true, code: "ELIGIBLE", reason: null });

    expect(
      evaluateEmailRetryEligibility({
        status: "failed",
        attempts: 5,
        max_attempts: 5,
        job_type: "inquiry_reply",
        delivery_mode: "resend"
      }).code
    ).toBe("MAX_ATTEMPTS_REACHED");

    expect(
      evaluateEmailRetryEligibility({
        status: "dead_letter",
        attempts: 6,
        max_attempts: 5,
        job_type: "registration_confirmation",
        delivery_mode: "mock"
      }).code
    ).toBe("MAX_ATTEMPTS_REACHED");

    // 3. Backend API enforcement & zero DB UPDATE on exhausted jobs
    const h = createBatch4BHarness();
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });

    const jobFailed4 = {
      ...h.jobs[0],
      id: "20000000-0000-4000-8000-000000000004",
      status: "failed",
      attempts: 4,
      max_attempts: 5,
      delivery_mode: "mock"
    };
    const jobFailed5 = {
      ...h.jobs[0],
      id: "20000000-0000-4000-8000-000000000005",
      status: "failed",
      attempts: 5,
      max_attempts: 5,
      delivery_mode: "mock",
      last_error: "5th attempt failed"
    };
    const jobDead5 = {
      ...h.jobs[0],
      id: "20000000-0000-4000-8000-000000000006",
      status: "dead_letter",
      attempts: 5,
      max_attempts: 5,
      delivery_mode: "mock",
      last_error: "Exhausted dead letter"
    };
    const jobOver6 = {
      ...h.jobs[0],
      id: "20000000-0000-4000-8000-000000000007",
      status: "dead_letter",
      attempts: 6,
      max_attempts: 5,
      delivery_mode: "resend",
      last_error: "Exceeded max"
    };
    h.jobs.push(jobFailed4, jobFailed5, jobDead5, jobOver6);

    // Details API reflects consistent eligibility
    const d4 = await request(app).get(`/api/admin/email-jobs/${jobFailed4.id}`).set("Authorization", "Bearer tok");
    expect(d4.status).toBe(200);
    expect(d4.body.retryEligibility).toEqual({ eligible: true, code: "ELIGIBLE", reason: null });

    const dDead5 = await request(app).get(`/api/admin/email-jobs/${jobDead5.id}`).set("Authorization", "Bearer tok");
    expect(dDead5.status).toBe(200);
    expect(dDead5.body.retryEligibility.eligible).toBe(false);
    expect(dDead5.body.retryEligibility.code).toBe("MAX_ATTEMPTS_REACHED");

    // Exhausted jobs rejected with 409 MAX_ATTEMPTS_REACHED, zero DB UPDATEs, original status/attempts/mode preserved
    const mutBefore = h.mutations.length;
    for (const exhausted of [jobFailed5, jobDead5, jobOver6]) {
      const origStatus = exhausted.status;
      const origAttempts = exhausted.attempts;
      const origMode = exhausted.delivery_mode;
      const origError = exhausted.last_error;

      const res = await request(app)
        .post(`/api/admin/email-jobs/${exhausted.id}/retry`)
        .set("Authorization", "Bearer tok");
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("MAX_ATTEMPTS_REACHED");
      expect(exhausted.status).toBe(origStatus);
      expect(exhausted.attempts).toBe(origAttempts);
      expect(exhausted.delivery_mode).toBe(origMode);
      expect(exhausted.last_error).toBe(origError);
    }
    expect(h.mutations.length).toBe(mutBefore);

    // 4/5 failed job succeeds cleanly and preserves attempts=4 & delivery_mode='mock'
    const ok4 = await request(app)
      .post(`/api/admin/email-jobs/${jobFailed4.id}/retry`)
      .set("Authorization", "Bearer tok");
    expect(ok4.status).toBe(200);
    expect(jobFailed4.status).toBe("pending");
    expect(jobFailed4.attempts).toBe(4);
    expect(jobFailed4.delivery_mode).toBe("mock");
  });

  it("consolidates correlated timeline events (Issue #32), uses simplified preview wording (Issue #36), and formats historical mock terminology (Issue #39)", async () => {
    const jobId = "30000000-0000-4000-8000-000000000010";
    const sentTs = "2026-12-16T13:26:00.000Z";

    // 1. Reliable correlation: audit inquiry_reply.simulated within 2s + matching summary.emailJobId merges with sent_at
    const timelineMerged = buildEmailJobTimeline(
      {
        id: jobId,
        job_type: "inquiry_reply",
        delivery_mode: "mock",
        provider: "mock",
        status: "sent",
        attempts: 1,
        max_attempts: 5,
        created_at: "2026-12-16T13:25:00.000Z",
        sent_at: sentTs
      },
      [
        {
          action: "inquiry_reply.submitted",
          created_at: "2026-12-16T13:25:01.000Z",
          target_type: "contact_message",
          summary: { emailJobId: jobId },
          actor_name: "Hacksphere"
        },
        {
          action: "inquiry_reply.failed",
          created_at: "2026-12-16T13:25:30.000Z",
          target_type: "contact_message",
          summary: { emailJobId: jobId },
          actor_name: "Hacksphere"
        },
        {
          action: "email_job.retried",
          created_at: "2026-12-16T13:25:45.000Z",
          target_type: "email_job",
          target_id: jobId,
          summary: { emailJobId: jobId },
          actor_name: "Hacksphere"
        },
        {
          action: "inquiry_reply.simulated",
          created_at: "2026-12-16T13:26:02.000Z",
          target_type: "contact_message",
          summary: { emailJobId: jobId },
          actor_name: "Hacksphere"
        }
      ]
    );

    const simEvents = timelineMerged.events.filter((e) => e.label === "Simulated Successfully");
    expect(simEvents).toHaveLength(1); // Consolidated!
    expect(simEvents[0].details).toContain("Provider: Mock Simulator");
    expect(simEvents[0].details).toContain("Administrator: Hacksphere");
    expect(simEvents[0].details).toContain("Simulated delivery — no external email dispatched.");
    // Distinct failure and manual retry preserved
    expect(timelineMerged.events.some((e) => e.label === "Delivery Attempt Failed")).toBe(true);
    expect(timelineMerged.events.some((e) => e.label === "Manual Retry Requested")).toBe(true);

    // 2. Uncorrelated event (gap > 10s) retains both with distinct source info
    const timelineUnmerged = buildEmailJobTimeline(
      {
        id: jobId,
        job_type: "inquiry_reply",
        delivery_mode: "mock",
        provider: "mock",
        status: "sent",
        attempts: 1,
        max_attempts: 5,
        created_at: "2026-12-16T13:25:00.000Z",
        sent_at: sentTs
      },
      [
        {
          action: "inquiry_reply.simulated",
          created_at: "2026-12-16T13:28:00.000Z", // 2 minutes apart -> do NOT merge
          target_type: "contact_message",
          summary: { emailJobId: jobId },
          actor_name: "Hacksphere"
        }
      ]
    );
    expect(timelineUnmerged.events.filter((e) => e.label === "Simulated Successfully")).toHaveLength(2);

    // 3. Issue #39: Historical unknown mode + provider=mock + status=sent
    const histTimeline = buildEmailJobTimeline({
      id: "30000000-0000-4000-8000-000000000011",
      job_type: "registration_confirmation",
      delivery_mode: "unknown",
      provider: "mock",
      status: "sent",
      attempts: 1,
      max_attempts: 5,
      created_at: "2026-12-10T10:00:00.000Z",
      sent_at: "2026-12-10T10:00:05.000Z"
    });
    const histSent = histTimeline.events.find((e) => e.type === "sent");
    expect(histSent.label).toBe("Historical Mock Processing Completed");
    expect(histSent.details).toContain("Provider: Mock Simulator");
    expect(histSent.details).toContain("Simulated delivery — no external email dispatched.");

    // 4. Issue #36: Simplified preview descriptions via API
    const h = createBatch4BHarness();
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });

    const savedReply = await request(app).get(`/api/admin/email-jobs/${h.jobs[0].id}`).set("Authorization", "Bearer tok");
    expect(savedReply.body.preview.accuracyNote).toBe("Preview generated from the saved reply.");

    const reconReg = await request(app).get(`/api/admin/email-jobs/${h.jobs[1].id}`).set("Authorization", "Bearer tok");
    expect(reconReg.body.preview.accuracyNote).toBe("Reconstructed preview. The original email may have looked different.");

    const unavailLeg = await request(app).get(`/api/admin/email-jobs/${h.jobs[4].id}`).set("Authorization", "Bearer tok");
    expect(unavailLeg.body.preview.accuracyNote).toBe("Email preview unavailable for this record.");
  });
});
