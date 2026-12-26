import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { resolveIstDateRange } from "../src/services/admin.service.js";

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
    RESEND_WEBHOOK_SECRET: "whsec_c2VjcmV0X25ldmVyX2xlYWs=",
    ...overrides
  });
}

function buildSampleJobs() {
  const baseTs = Date.UTC(2026, 11, 20, 12, 0, 0); // 2026-12-20T17:30:00+05:30
  return [
    {
      id: "00000000-0000-4000-8000-000000000001",
      idempotency_key: "k-1",
      team_id: "t-1",
      participant_id: "p-1",
      job_type: "registration_confirmation",
      recipient_email: "alice.sharma@college.edu",
      recipient_name: "Alice Sharma",
      payload: { secretToken: "should-never-appear-in-queue-api" },
      status: "pending",
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs + 60_000).toISOString(),
      locked_at: null,
      provider: "mock",
      delivery_mode: "mock",
      provider_message_id: null,
      last_error: null,
      sent_at: null,
      delivered_at: null,
      created_at: new Date(baseTs).toISOString(),
      updated_at: new Date(baseTs).toISOString(),
      reference_code: "HW27-ALPHA01",
      team_name: "Alpha Wizards"
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      idempotency_key: "k-2",
      team_id: "t-2",
      participant_id: "p-2",
      job_type: "shortlisting_notification",
      recipient_email: "rohan_50%@college.edu",
      recipient_name: "Rohan Verma",
      payload: {},
      status: "processing",
      attempts: 1,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs - 3600_000).toISOString(),
      locked_at: new Date(baseTs - 3500_000).toISOString(),
      provider: "mock",
      delivery_mode: "mock",
      provider_message_id: null,
      last_error: null,
      sent_at: null,
      delivered_at: null,
      created_at: new Date(baseTs - 3600_000).toISOString(),
      updated_at: new Date(baseTs - 3500_000).toISOString(),
      reference_code: "HW27-BETA002",
      team_name: "Beta Owls"
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      idempotency_key: "k-3",
      team_id: "t-3",
      participant_id: "p-3",
      job_type: "approval_notification",
      recipient_email: "neha.kapoor@college.edu",
      recipient_name: "Neha Kapoor",
      payload: {},
      status: "sent",
      attempts: 1,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs - 7200_000).toISOString(),
      locked_at: null,
      provider: "mock",
      delivery_mode: "mock",
      provider_message_id: "mock_3",
      last_error: null,
      sent_at: new Date(baseTs - 7100_000).toISOString(),
      delivered_at: null,
      created_at: new Date(baseTs - 7200_000).toISOString(),
      updated_at: new Date(baseTs - 7100_000).toISOString(),
      reference_code: "HW27-GAMMA03",
      team_name: "Gamma Spark"
    },
    {
      id: "00000000-0000-4000-8000-000000000004",
      idempotency_key: "k-4",
      team_id: "t-4",
      participant_id: "p-4",
      job_type: "participant_pass",
      recipient_email: "aarav.live@college.edu",
      recipient_name: "Aarav Mehta",
      payload: {},
      status: "delivered",
      attempts: 1,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs - 86400_000 * 2).toISOString(),
      locked_at: null,
      provider: "resend",
      delivery_mode: "resend",
      provider_message_id: "re_live_4",
      last_error: null,
      sent_at: new Date(baseTs - 86400_000 * 2 + 1000).toISOString(),
      delivered_at: new Date(baseTs - 86400_000 * 2 + 5000).toISOString(),
      created_at: new Date(baseTs - 86400_000 * 2).toISOString(),
      updated_at: new Date(baseTs - 86400_000 * 2 + 5000).toISOString(),
      reference_code: "HW27-DELTA04",
      team_name: "Delta Phoenix"
    },
    {
      id: "00000000-0000-4000-8000-000000000005",
      idempotency_key: "k-5",
      team_id: "t-5",
      participant_id: "p-5",
      job_type: "rejection_notification",
      recipient_email: "vikram.fail@college.edu",
      recipient_name: "Vikram Rao",
      payload: {},
      status: "failed",
      attempts: 2,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs + 120_000).toISOString(),
      locked_at: null,
      provider: "resend",
      delivery_mode: "resend",
      provider_message_id: null,
      last_error: "429 rate limit",
      sent_at: null,
      delivered_at: null,
      created_at: new Date(baseTs - 86400_000 * 5).toISOString(),
      updated_at: new Date(baseTs - 86400_000 * 5 + 3000).toISOString(),
      reference_code: "HW27-EPSIL05",
      team_name: "Epsilon"
    },
    {
      id: "00000000-0000-4000-8000-000000000006",
      idempotency_key: "k-6",
      team_id: "t-6",
      participant_id: "p-6",
      job_type: "cancellation_notification",
      recipient_email: "legacy.unknown@college.edu",
      recipient_name: "Legacy User",
      payload: {},
      status: "dead_letter",
      attempts: 5,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs - 86400_000 * 12).toISOString(),
      locked_at: null,
      provider: "mock",
      delivery_mode: "unknown",
      provider_message_id: null,
      last_error: "Legacy record",
      sent_at: null,
      delivered_at: null,
      created_at: new Date(baseTs - 86400_000 * 12).toISOString(),
      updated_at: new Date(baseTs - 86400_000 * 12 + 2000).toISOString(),
      reference_code: "HW27-ZETA006",
      team_name: "Zeta"
    },
    {
      id: "00000000-0000-4000-8000-000000000007",
      idempotency_key: "k-7",
      team_id: "t-7",
      participant_id: "p-7",
      job_type: "withdrawal_confirmation",
      recipient_email: "withdrawn@college.edu",
      recipient_name: "Ananya Iyer",
      payload: {},
      status: "sent",
      attempts: 1,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs - 86400_000 * 25).toISOString(),
      locked_at: null,
      provider: "resend",
      delivery_mode: "resend",
      provider_message_id: "re_7",
      last_error: null,
      sent_at: new Date(baseTs - 86400_000 * 25 + 1000).toISOString(),
      delivered_at: null,
      created_at: new Date(baseTs - 86400_000 * 25).toISOString(),
      updated_at: new Date(baseTs - 86400_000 * 25 + 1000).toISOString(),
      reference_code: "HW27-ETA0007",
      team_name: "Eta"
    },
    {
      id: "00000000-0000-4000-8000-000000000008",
      idempotency_key: "k-8",
      team_id: null,
      participant_id: null,
      job_type: "inquiry_reply",
      recipient_email: "owl.sender@college.edu",
      recipient_name: "Diya Nair",
      payload: {},
      status: "sent",
      attempts: 1,
      max_attempts: 5,
      next_attempt_at: new Date(baseTs - 1800_000).toISOString(),
      locked_at: null,
      provider: "mock",
      delivery_mode: "mock",
      provider_message_id: "mock_8",
      last_error: null,
      sent_at: new Date(baseTs - 1700_000).toISOString(),
      delivered_at: null,
      created_at: new Date(baseTs - 1800_000).toISOString(),
      updated_at: new Date(baseTs - 1700_000).toISOString(),
      reference_code: null,
      team_name: null
    }
  ];
}

function createEmailQueueHarness(jobs = buildSampleJobs()) {
  const adminProfile = {
    id: "11111111-1111-4111-8111-111111111111",
    email: "alice.admin@hackwarts.dev",
    display_name: "Alice Headmaster",
    role: "super_admin",
    is_active: true
  };
  const mutationsExecuted = [];

  function applyWhere(sql, params) {
    let filtered = [...jobs];
    // Parse parameter bindings sequentially based on clauses present in listEmailJobs
    const clauses = [];
    const statusMatch = sql.match(/j\.status = \$(\d+)/);
    if (statusMatch) clauses.push({ type: "status", val: params[Number(statusMatch[1]) - 1] });
    const typeMatch = sql.match(/j\.job_type = \$(\d+)/);
    if (typeMatch) clauses.push({ type: "jobType", val: params[Number(typeMatch[1]) - 1] });
    const modeMatch = sql.match(/j\.delivery_mode = \$(\d+)/);
    if (modeMatch) clauses.push({ type: "deliveryMode", val: params[Number(modeMatch[1]) - 1] });
    const gteMatch = sql.match(/j\.created_at >= \$(\d+)::timestamptz/);
    if (gteMatch) clauses.push({ type: "from", val: new Date(params[Number(gteMatch[1]) - 1]).getTime() });
    const lteMatch = sql.match(/j\.created_at <= \$(\d+)::timestamptz/);
    if (lteMatch) clauses.push({ type: "to", val: new Date(params[Number(lteMatch[1]) - 1]).getTime() });
    const likeMatch = sql.match(/j\.recipient_email ILIKE \$(\d+)/);
    if (likeMatch) {
      const rawLike = String(params[Number(likeMatch[1]) - 1]);
      // Unwrap %...% and unescape \, %, _
      const inner = rawLike.slice(1, -1).replace(/\\([%_\\])/g, "$1").toLowerCase();
      clauses.push({ type: "q", val: inner });
    }

    for (const c of clauses) {
      if (c.type === "status") filtered = filtered.filter((j) => j.status === c.val);
      if (c.type === "jobType") filtered = filtered.filter((j) => j.job_type === c.val);
      if (c.type === "deliveryMode") filtered = filtered.filter((j) => j.delivery_mode === c.val);
      if (c.type === "from") filtered = filtered.filter((j) => new Date(j.created_at).getTime() >= c.val);
      if (c.type === "to") filtered = filtered.filter((j) => new Date(j.created_at).getTime() <= c.val);
      if (c.type === "q") {
        filtered = filtered.filter((j) =>
          [j.recipient_email, j.recipient_name || "", j.reference_code || "", j.job_type, j.id]
            .some((field) => String(field).toLowerCase().includes(c.val))
        );
      }
    }
    return filtered;
  }

  const query = async (sql, params = []) => {
    const s = String(sql).trim();
    if (/^(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE)/i.test(s)) {
      mutationsExecuted.push(s);
    }

    if (s.includes("FROM hackwarts.admin_profiles")) {
      return { rows: params[0] === adminProfile.id ? [adminProfile] : [] };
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
            live_provider_accepted: jobs.filter(
              (j) => j.delivery_mode === "resend" && (j.status === "sent" || j.status === "delivered")
            ).length,
            unknown_mode_jobs: jobs.filter((j) => j.delivery_mode === "unknown").length
          }
        ]
      };
    }

    if (s.includes("AS filtered_total")) {
      const matched = applyWhere(s, params);
      return { rows: [{ filtered_total: matched.length }] };
    }

    if (s.includes("FROM hackwarts.email_jobs j") && s.includes("ORDER BY j.created_at DESC, j.id DESC")) {
      // Ensure j.payload is never selected in email queue dashboard queries
      expect(s).not.toContain("j.payload");
      const matched = applyWhere(s, params).sort((a, b) => {
        const diff = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      });
      const limit = Number(params[params.length - 2] ?? 25);
      const offset = Number(params[params.length - 1] ?? 0);
      const rows = matched.slice(offset, offset + limit).map(({ payload: _omitted, ...rest }) => rest);
      return { rows };
    }

    return { rows: [] };
  };

  const pool = {
    query,
    connect: async () => ({ query, release: () => {} })
  };

  const authProvider = {
    getUser: async () => ({ data: { user: { id: adminProfile.id, email: adminProfile.email } }, error: null })
  };

  return { pool, authProvider, mutationsExecuted };
}

describe("Batch 4A — Email Queue Dashboard Read-Only API, Filters, Pagination & Security", () => {
  it("rejects unauthorized requests and never exposes sensitive config or email payloads", async () => {
    const h = createEmailQueueHarness();
    const app = createApp(makeConfig({ EMAIL_MODE: "mock", EMAIL_WORKER_ENABLED: "false" }), {
      pool: h.pool,
      authProvider: h.authProvider
    });

    const unauth = await request(app).get("/api/admin/email-jobs");
    expect(unauth.status).toBe(401);

    const ok = await request(app)
      .get("/api/admin/email-jobs")
      .set("Authorization", "Bearer tok");
    expect(ok.status).toBe(200);
    expect(ok.body.environment).toEqual({ emailMode: "mock", workerEnabled: false });

    const serialized = JSON.stringify(ok.body);
    expect(serialized).not.toContain("re_secret_should_never_leak");
    expect(serialized).not.toContain("supersecret");
    expect(serialized).not.toContain("test-session-secret");
    expect(serialized).not.toContain("whsec_");
    expect(serialized).not.toContain("should-never-appear-in-queue-api");
    expect(h.mutationsExecuted).toHaveLength(0);
  });

  it("returns accurate database-wide counts, delivery-mode totals, and deterministic ordering across pagination", async () => {
    // Generate 30 jobs to test pageSize=25 pagination while keeping global counts unaffected
    const thirtyJobs = Array.from({ length: 30 }, (_, idx) => {
      const n = idx + 1;
      return {
        ...buildSampleJobs()[0],
        id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
        idempotency_key: `bulk-${n}`,
        recipient_email: `user${n}@college.edu`,
        status: n <= 10 ? "pending" : n <= 20 ? "sent" : "delivered",
        delivery_mode: n <= 25 ? "mock" : "resend",
        provider: n <= 25 ? "mock" : "resend",
        created_at: new Date(Date.UTC(2026, 11, 20, 10, 0, n % 60)).toISOString()
      };
    });

    const h = createEmailQueueHarness(thirtyJobs);
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });

    const page1 = await request(app)
      .get("/api/admin/email-jobs?status=pending&page=1&pageSize=25")
      .set("Authorization", "Bearer tok");
    expect(page1.status).toBe(200);
    // Global counts reflect all 30 jobs even though status=pending filter is active
    expect(page1.body.counts).toEqual({
      total: 30,
      pending: 10,
      processing: 0,
      sent: 10,
      delivered: 10,
      failed: 0,
      deadLetter: 0,
      simulatedJobs: 15,
      mockModeJobs: 25,
      liveProviderAccepted: 5,
      unknownModeJobs: 0
    });
    expect(page1.body.pagination).toEqual({
      page: 1,
      pageSize: 25,
      totalMatching: 10,
      totalPages: 1
    });
    expect(page1.body.jobs).toHaveLength(10);

    // Unfiltered page 1 (25 items) & page 2 (5 items) with deterministic tie-breaking
    const p1 = await request(app)
      .get("/api/admin/email-jobs?page=1&pageSize=25")
      .set("Authorization", "Bearer tok");
    const p2 = await request(app)
      .get("/api/admin/email-jobs?page=2&pageSize=25")
      .set("Authorization", "Bearer tok");
    expect(p1.body.jobs).toHaveLength(25);
    expect(p2.body.jobs).toHaveLength(5);
    expect(p1.body.pagination.totalPages).toBe(2);
    const allIds = [...p1.body.jobs.map((j) => j.id), ...p2.body.jobs.map((j) => j.id)];
    expect(new Set(allIds).size).toBe(30);
  });

  it("supports filtering across every email type, status, delivery mode, recipient/ref search, special chars, and empty results", async () => {
    const h = createEmailQueueHarness(buildSampleJobs());
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });

    // Every status filter
    for (const st of ["pending", "processing", "sent", "delivered", "failed", "dead_letter"]) {
      const r = await request(app).get(`/api/admin/email-jobs?status=${st}`).set("Authorization", "Bearer tok");
      expect(r.status).toBe(200);
      expect(r.body.jobs.length).toBeGreaterThanOrEqual(1);
      expect(r.body.jobs.every((j) => j.status === st)).toBe(true);
    }

    // Every jobType filter
    for (const jt of [
      "registration_confirmation",
      "shortlisting_notification",
      "approval_notification",
      "participant_pass",
      "rejection_notification",
      "cancellation_notification",
      "withdrawal_confirmation",
      "inquiry_reply"
    ]) {
      const r = await request(app).get(`/api/admin/email-jobs?jobType=${jt}`).set("Authorization", "Bearer tok");
      expect(r.status).toBe(200);
      expect(r.body.jobs).toHaveLength(1);
      expect(r.body.jobs[0].job_type).toBe(jt);
    }

    // Delivery mode isolation: mock vs resend vs unknown
    const mockRes = await request(app).get("/api/admin/email-jobs?deliveryMode=mock").set("Authorization", "Bearer tok");
    expect(mockRes.body.jobs.every((j) => j.delivery_mode === "mock")).toBe(true);
    const unkRes = await request(app).get("/api/admin/email-jobs?deliveryMode=unknown").set("Authorization", "Bearer tok");
    expect(unkRes.body.jobs).toHaveLength(1);
    expect(unkRes.body.jobs[0].delivery_mode).toBe("unknown");

    // Search by team reference, recipient email with special LIKE chars (_ and %), and combined filters
    const refSearch = await request(app).get("/api/admin/email-jobs?q=HW27-GAMMA03").set("Authorization", "Bearer tok");
    expect(refSearch.body.jobs).toHaveLength(1);
    expect(refSearch.body.jobs[0].recipient_email).toBe("neha.kapoor@college.edu");

    const specialSearch = await request(app)
      .get(`/api/admin/email-jobs?q=${encodeURIComponent("rohan_50%")}`)
      .set("Authorization", "Bearer tok");
    expect(specialSearch.status).toBe(200);
    expect(specialSearch.body.jobs).toHaveLength(1);
    expect(specialSearch.body.jobs[0].id).toBe("00000000-0000-4000-8000-000000000002");

    const combined = await request(app)
      .get("/api/admin/email-jobs?status=sent&deliveryMode=mock&jobType=inquiry_reply&q=diya")
      .set("Authorization", "Bearer tok");
    expect(combined.status).toBe(200);
    expect(combined.body.jobs).toHaveLength(1);
    expect(combined.body.jobs[0].recipient_email).toBe("owl.sender@college.edu");

    // Empty result set
    const emptyRes = await request(app)
      .get("/api/admin/email-jobs?q=nonexistent-team-99999")
      .set("Authorization", "Bearer tok");
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.jobs).toEqual([]);
    expect(emptyRes.body.pagination).toEqual({ page: 1, pageSize: 25, totalMatching: 0, totalPages: 1 });
  });

  it("computes accurate Asia/Kolkata (IST) date boundaries and rejects invalid query parameters", async () => {
    // 2026-12-20T19:30:00Z is 2026-12-21 01:00:00 IST (already Dec 21 in IST!)
    const utcEvening = new Date("2026-12-20T19:30:00Z");
    const todayRange = resolveIstDateRange({ datePreset: "today", now: utcEvening });
    expect(todayRange).toEqual({
      fromIso: "2026-12-21T00:00:00+05:30",
      toIso: "2026-12-21T23:59:59.999+05:30"
    });

    const sevenDayRange = resolveIstDateRange({ datePreset: "7d", now: utcEvening });
    expect(sevenDayRange).toEqual({
      fromIso: "2026-12-15T00:00:00+05:30",
      toIso: "2026-12-21T23:59:59.999+05:30"
    });

    const customRange = resolveIstDateRange({
      datePreset: "custom",
      dateFrom: "2026-12-10",
      dateTo: "2026-12-16"
    });
    expect(customRange).toEqual({
      fromIso: "2026-12-10T00:00:00+05:30",
      toIso: "2026-12-16T23:59:59.999+05:30"
    });

    const h = createEmailQueueHarness();
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });

    for (const badQs of [
      "status=bogus_status",
      "jobType=unknown_type",
      "deliveryMode=smtp",
      "pageSize=30",
      "page=0",
      "dateFrom=2026-02-30",
      "dateFrom=2026-12-20&dateTo=2026-12-10"
    ]) {
      const r = await request(app).get(`/api/admin/email-jobs?${badQs}`).set("Authorization", "Bearer tok");
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("VALIDATION_ERROR");
    }
  });
});
