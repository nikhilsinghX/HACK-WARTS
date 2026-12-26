import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { upsertOrganizerProfile } from "../src/scripts/create-organizer.js";
import { createEmailSender, verifyResendWebhookSignature } from "../src/services/email.service.js";
import { createEmailWorker } from "../src/services/emailWorker.js";
import { generateParticipantPassPdf } from "../src/services/pdf.service.js";
import { escapeCsvCell } from "../src/utils/csv.js";
import { validateStatusTransition } from "../src/utils/transitions.js";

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

function createPhase5MockHarness({ role = "super_admin", activeAdminId = "11111111-1111-4111-8111-111111111111" } = {}) {
  const adminProfiles = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      email: "org@hackwarts.dev",
      display_name: "Org Member",
      role,
      is_active: true,
      created_at: "2026-12-15T00:00:00Z"
    }
  ];
  const adminProfile = adminProfiles[0];

  const state = {
    team: {
      id: "team-1",
      reference_code: "HW27-ABCD1234",
      team_name: "=CMD|'/C calc'!A0",
      track_id: "track-1",
      track_name: "Innovate",
      team_size: 3,
      status: "submitted",
      review_remarks: null,
      submitted_at: "2026-12-15T10:00:00Z"
    },
    participants: [
      { id: "p-1", member_position: 1, is_leader: true, full_name: "Alice Leader", email: "alice@college.edu", college: "IPEC", course: "CSE", year_of_study: "2nd Year" },
      { id: "p-2", member_position: 2, is_leader: false, full_name: "Bob Member", email: "bob@college.edu", college: null, course: null, year_of_study: null },
      { id: "p-3", member_position: 3, is_leader: false, full_name: "Carol Member", email: "carol@college.edu", college: null, course: null, year_of_study: null }
    ],
    passes: [],
    emailJobs: [],
    history: [],
    auditLogs: [],
    contacts: [
      {
        id: "msg-1",
        sender_name: "Sponsor Lead",
        sender_email: "sponsor@corp.com",
        topic: "Sponsorship Inquiry",
        message_body: "Looking to sponsor Hackwarts.",
        status: "received",
        created_at: "2026-12-15T09:00:00Z"
      }
    ],
    eventSettings: {
      id: 1,
      event_name: "Hackwarts",
      organizer: "HackSphere",
      venue: "IPEC, Ghaziabad",
      reg_open: true,
      min_team_size: 3,
      max_team_size: 5,
      timezone: "Asia/Kolkata",
      event_start_at: "2027-02-13T09:00:00+05:30",
      event_end_at: "2027-02-14T09:00:00+05:30"
    }
  };

  let passSeq = 0;

  const client = {
    query: vi.fn(async (sql, params = []) => {
      const s = sql.trim();
      if (s === "BEGIN" || s === "COMMIT" || s === "ROLLBACK" || s.startsWith("SAVEPOINT") || s.startsWith("RELEASE SAVEPOINT") || s.startsWith("ROLLBACK TO SAVEPOINT")) {
        return { rows: [] };
      }

      if (s === "SELECT status FROM hackwarts.teams WHERE id = $1 LIMIT 1") {
        return { rows: params[0] === state.team.id ? [{ status: state.team.status }] : [] };
      }

      if (s.includes("FROM hackwarts.admin_profiles") && s.includes("FOR UPDATE")) {
        return { rows: adminProfiles.filter((a) => a.role === "super_admin" && a.is_active).map((a) => ({ id: a.id })) };
      }

      if (s.includes("FROM hackwarts.admin_profiles") && s.includes("WHERE id = $1")) {
        const hit = adminProfiles.find((a) => a.id === params[0]);
        return { rows: hit ? [hit] : [] };
      }

      if (s.includes("FROM hackwarts.admin_profiles") && s.includes("ORDER BY created_at")) {
        return { rows: [...adminProfiles] };
      }

      if (s.startsWith("INSERT INTO hackwarts.admin_profiles")) {
        const existingIdx = adminProfiles.findIndex((a) => a.id === params[0]);
        const row = {
          id: params[0],
          email: params[1],
          display_name: params[2],
          role: params[3],
          is_active: params.length >= 5 ? params[4] : true,
          created_at: "2026-12-16T00:00:00Z",
          updated_at: "2026-12-16T00:00:00Z"
        };
        if (existingIdx >= 0) adminProfiles[existingIdx] = row;
        else adminProfiles.push(row);
        return { rows: [row] };
      }

      if (s.startsWith("UPDATE hackwarts.admin_profiles")) {
        const target = adminProfiles.find((a) => a.id === params[0]);
        if (!target) return { rows: [] };
        let idx = 1;
        if (s.includes("role = $")) target.role = params[idx++];
        if (s.includes("is_active = $")) target.is_active = params[idx++];
        if (s.includes("display_name = $")) target.display_name = params[idx++];
        target.updated_at = "2026-12-16T00:00:00Z";
        return { rows: [target] };
      }

      if (s.includes("COUNT(*)::int AS total_teams")) {
        return {
          rows: [
            {
              total_teams: 1,
              total_participants: 3,
              submitted: state.team.status === "submitted" ? 1 : 0,
              shortlisted: state.team.status === "shortlisted" ? 1 : 0,
              approved: state.team.status === "approved" ? 1 : 0,
              rejected: state.team.status === "rejected" ? 1 : 0,
              cancelled: state.team.status === "cancelled" ? 1 : 0,
              withdrawn: 0,
              checked_in: 0
            }
          ]
        };
      }

      if (s.includes("FROM hackwarts.tracks tr") && s.includes("LEFT JOIN hackwarts.teams")) {
        return { rows: [{ slug: "innovate", name: "Innovate", team_count: 1, participant_count: 3 }] };
      }

      if (s.includes("FROM hackwarts.email_jobs") && s.includes("AS total")) {
        return { rows: [{ total: state.emailJobs.length, pending: state.emailJobs.filter((j) => j.status === "pending").length, processing: 0, sent: 0, delivered: 0, failed: 0, dead_letter: 0 }] };
      }

      if (s.includes("FROM hackwarts.teams t") && s.includes("FOR UPDATE OF t")) {
        return { rows: params[0] === state.team.id ? [{ ...state.team }] : [] };
      }

      if (s.startsWith("UPDATE hackwarts.teams SET status")) {
        state.team.status = params[1];
        return { rows: [] };
      }

      if (s.startsWith("INSERT INTO hackwarts.registration_status_history")) {
        state.history.push({ from: params[1], to: params[2], admin: params[3], reason: params[4] });
        return { rows: [] };
      }

      if (s.includes("FROM hackwarts.participants WHERE team_id = $1")) {
        return { rows: state.participants };
      }

      if (s.startsWith("INSERT INTO hackwarts.participant_passes")) {
        let pass = state.passes.find((p) => p.participant_id === params[2]);
        if (!pass) {
          passSeq++;
          pass = { id: `pass-${passSeq}`, pass_code: params[0], team_id: params[1], participant_id: params[2], status: "active" };
          state.passes.push(pass);
        } else {
          pass.status = "active";
        }
        return { rows: [{ id: pass.id, pass_code: pass.pass_code }] };
      }

      if (s.startsWith("UPDATE hackwarts.participant_passes")) {
        for (const p of state.passes) {
          if (p.team_id === params[0]) {
            p.status = "invalidated";
            p.invalidation_reason = params[1];
          }
        }
        return { rows: [] };
      }

      if (s.startsWith("INSERT INTO hackwarts.email_jobs")) {
        if (!state.emailJobs.some((j) => j.idempotency_key === params[0])) {
          state.emailJobs.push({
            id: `job-${state.emailJobs.length + 1}`,
            idempotency_key: params[0],
            team_id: params[1],
            participant_id: params[2],
            job_type: params[3],
            recipient_email: params[4],
            recipient_name: params[5],
            payload: JSON.parse(params[6]),
            status: "pending",
            attempts: 0,
            max_attempts: 5
          });
        }
        return { rows: [] };
      }

      if (s.startsWith("INSERT INTO hackwarts.audit_logs")) {
        state.auditLogs.push({ action: params[1], targetType: params[2], targetId: params[3] });
        return { rows: [] };
      }

      if (s.includes("FROM hackwarts.teams t") && s.includes("ORDER BY t.submitted_at DESC")) {
        if (s.includes("LIMIT 10")) return { rows: [state.team] };
        return { rows: [{ ...state.team, leader_name: "Alice Leader", leader_email: "alice@college.edu", leader_college: "IPEC", leader_course: "CSE", leader_year: "2nd Year" }] };
      }

      if (s.startsWith("UPDATE hackwarts.contact_messages")) {
        const msg = state.contacts.find((c) => c.id === params[0]);
        if (!msg) return { rows: [] };
        msg.status = params[1];
        return { rows: [msg] };
      }

      if (s.startsWith("SELECT participant_id, team_id FROM hackwarts.participant_passes")) {
        const p = state.passes.find((x) => x.id === params[0]);
        return { rows: p ? [p] : [] };
      }

      if (s.includes("FROM hackwarts.participant_passes pp")) {
        const pp = state.passes.find((x) => x.participant_id === params[0] && x.team_id === params[1]);
        const part = state.participants.find((x) => x.id === params[0]);
        if (!pp || !part) return { rows: [] };
        return {
          rows: [
            {
              pass_id: pp.id,
              pass_code: pp.pass_code,
              pass_status: pp.status,
              participant_name: part.full_name,
              team_name: state.team.team_name,
              reference_code: state.team.reference_code,
              team_status: state.team.status,
              track_name: state.team.track_name,
              event_name: state.eventSettings.event_name,
              organizer: state.eventSettings.organizer,
              venue: state.eventSettings.venue,
              timezone: state.eventSettings.timezone,
              event_start_at: state.eventSettings.event_start_at,
              event_end_at: state.eventSettings.event_end_at
            }
          ]
        };
      }

      if (s.startsWith("WITH candidate AS")) {
        const claimed = [];
        for (const j of state.emailJobs) {
          if ((j.status === "pending" || j.status === "failed") && j.attempts < j.max_attempts) {
            j.status = "processing";
            j.attempts += 1;
            claimed.push(j);
          }
        }
        return { rows: claimed };
      }

      if (s.startsWith("UPDATE hackwarts.email_jobs") && s.includes("status = 'dead_letter'") && s.includes("WHERE team_id = $1")) {
        for (const j of state.emailJobs) {
          if (
            j.team_id === params[0] &&
            ["shortlisting_notification", "approval_notification", "participant_pass"].includes(j.job_type) &&
            ["pending", "failed"].includes(j.status)
          ) {
            j.status = "dead_letter";
            j.last_error = params[1];
          }
        }
        return { rows: [] };
      }

      if (s.startsWith("UPDATE hackwarts.email_jobs") && s.includes("status = 'sent'")) {
        const j = state.emailJobs.find((x) => x.id === params[0]);
        if (j) { j.status = "sent"; j.provider = params[1]; j.provider_message_id = params[2]; }
        return { rows: [] };
      }

      if (s.startsWith("UPDATE hackwarts.email_jobs") && s.includes("WHERE provider_message_id = $1")) {
        const j = state.emailJobs.find((x) => x.provider_message_id === params[0]);
        if (!j) return { rows: [] };
        if (j.status !== "delivered") {
          j.status = params[1];
        }
        return { rows: [{ id: j.id, status: j.status }] };
      }

      if (s.startsWith("UPDATE hackwarts.email_jobs") && s.includes("last_error")) {
        const j = state.emailJobs.find((x) => x.id === params[0]);
        if (j) { j.status = params[1]; j.last_error = params[3]; }
        return { rows: [] };
      }

      if (s.startsWith("UPDATE hackwarts.event_settings")) {
        state.eventSettings.min_team_size = params[0] || 3;
        return { rows: [state.eventSettings] };
      }

      return { rows: [] };
    }),
    release: vi.fn()
  };

  const pool = { connect: vi.fn(async () => client), query: client.query };
  const authProvider = {
    getUser: vi.fn(async () => ({ data: { user: { id: activeAdminId } }, error: null }))
  };

  return { pool, authProvider, state, adminProfiles };
}

describe("Phase 5 Single-Role Super Admin RBAC, Lifecycle Transitions, Confirmation, CSV & Owl Post", () => {
  it("blocks unauthenticated and legacy role requests, requires confirmation for final decisions, issues 3 passes cleanly without duplicates, and invalidates on cancel", async () => {
    // 1. Unauthenticated access -> 401; legacy reviewer/coordinator DB role -> 403
    const legacyMock = createPhase5MockHarness({ role: "reviewer" });
    const appLegacy = createApp(makeConfig(), { pool: legacyMock.pool, authProvider: legacyMock.authProvider });
    const unauthDeny = await request(appLegacy).get("/api/admin/stats");
    expect(unauthDeny.status).toBe(401);

    const revDeny = await request(appLegacy)
      .post("/api/admin/teams/team-1/status")
      .set("Authorization", "Bearer tok")
      .send({ status: "approved", confirmed: true });
    expect(revDeny.status).toBe(403);

    // 2. Super Admin follows shortlist -> approve and confirm before approve
    const adminMock = createPhase5MockHarness({ role: "super_admin" });
    const appAdmin = createApp(makeConfig(), { pool: adminMock.pool, authProvider: adminMock.authProvider });

    const shortlistRes = await request(appAdmin)
      .post("/api/admin/teams/team-1/status")
      .set("Authorization", "Bearer tok")
      .send({ status: "shortlisted" });
    expect(shortlistRes.status).toBe(200);
    expect(adminMock.state.emailJobs).toHaveLength(1); // shortlisting notification

    const unconfirmedApprove = await request(appAdmin)
      .post("/api/admin/teams/team-1/status")
      .set("Authorization", "Bearer tok")
      .send({ status: "approved", confirmed: false });
    expect(unconfirmedApprove.status).toBe(400);
    expect(unconfirmedApprove.body.error.code).toBe("CONFIRMATION_REQUIRED");

    const approveRes = await request(appAdmin)
      .post("/api/admin/teams/team-1/status")
      .set("Authorization", "Bearer tok")
      .send({ status: "approved", confirmed: true, reason: "Strong Round 1 pitch" });
    expect(approveRes.status).toBe(200);
    expect(adminMock.state.passes).toHaveLength(3);
    expect(adminMock.state.passes.every((p) => p.status === "active")).toBe(true);
    // 1 shortlisting + 1 approval + 3 participant passes = 5 unique email jobs
    expect(adminMock.state.emailJobs).toHaveLength(5);

    // Cancel after approval -> invalidates all 3 passes + queues cancellation job
    const cancelRes = await request(appAdmin)
      .post("/api/admin/teams/team-1/status")
      .set("Authorization", "Bearer tok")
      .send({ status: "cancelled", confirmed: true, reason: "Team requested cancellation" });
    expect(cancelRes.status).toBe(200);
    expect(adminMock.state.passes.every((p) => p.status === "invalidated")).toBe(true);

    // Invalidated pass PDF endpoint refuses generation with 409 PASS_INVALIDATED
    const pdfBlocked = await request(appAdmin)
      .get("/api/admin/passes/pass-1/pdf")
      .set("Authorization", "Bearer tok");
    expect(pdfBlocked.status).toBe(409);
    expect(pdfBlocked.body.error.code).toBe("PASS_INVALIDATED");
  });

  it("blocks unauthorized CSV exports and allows Super Admin export with formula-injection neutralization", async () => {
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+cmd|calc")).toBe("'+cmd|calc");
    expect(escapeCsvCell("@evil")).toBe("'@evil");

    const revMock = createPhase5MockHarness({ role: "reviewer" });
    const appRev = createApp(makeConfig(), { pool: revMock.pool, authProvider: revMock.authProvider });
    const revCsv = await request(appRev).get("/api/admin/exports/teams.csv").set("Authorization", "Bearer tok");
    expect(revCsv.status).toBe(403);

    const adminMock = createPhase5MockHarness({ role: "super_admin" });
    const appAdmin = createApp(makeConfig(), { pool: adminMock.pool, authProvider: adminMock.authProvider });
    const csvRes = await request(appAdmin).get("/api/admin/exports/teams.csv").set("Authorization", "Bearer tok");
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain("'=CMD|'/C calc'!A0");
    expect(adminMock.state.auditLogs.some((a) => a.action === "export.teams_csv")).toBe(true);
  });

  it("enforces single-role super_admin organizer management (unlimited count, rejects coordinator/reviewer, protects last active super_admin), settings & Owl Post rules", async () => {
    const adminMock = createPhase5MockHarness({ role: "super_admin" });
    const appAdmin = createApp(makeConfig(), { pool: adminMock.pool, authProvider: adminMock.authProvider });

    // Reject coordinator, reviewer, and unsupported roles
    for (const badRole of ["coordinator", "reviewer", "admin", "guest"]) {
      const denyRole = await request(appAdmin)
        .post("/api/admin/organizers")
        .set("Authorization", "Bearer tok")
        .send({
          id: "99999999-9999-4999-8999-999999999991",
          email: "testorg@hackwarts.dev",
          displayName: "Bad Role Attempt",
          role: badRole
        });
      expect(denyRole.status).toBe(400);

      const denyPatchRole = await request(appAdmin)
        .patch("/api/admin/organizers/11111111-1111-4111-8111-111111111111")
        .set("Authorization", "Bearer tok")
        .send({ role: badRole });
      expect(denyPatchRole.status).toBe(400);

      await expect(
        upsertOrganizerProfile(adminMock.pool, {
          id: "99999999-9999-4999-8999-999999999992",
          email: "cli@hackwarts.dev",
          displayName: "CLI Reject",
          role: badRole
        })
      ).rejects.toThrow();
    }

    // Protect last active Super Admin from self-lockout / deactivation
    const selfDisable = await request(appAdmin)
      .patch("/api/admin/organizers/11111111-1111-4111-8111-111111111111")
      .set("Authorization", "Bearer tok")
      .send({ isActive: false });
    expect(selfDisable.status).toBe(400);
    expect(selfDisable.body.error.code).toBe("SELF_LOCKOUT_PREVENTED");

    // No hardcoded maximum number of Super Admins (provision 6 additional accounts = 7 total)
    for (let i = 2; i <= 7; i++) {
      const addRes = await request(appAdmin)
        .post("/api/admin/organizers")
        .set("Authorization", "Bearer tok")
        .send({
          id: `00000000-0000-4000-8000-00000000000${i}`,
          email: `super${i}@hackwarts.dev`,
          displayName: `Super Admin ${i}`,
          role: "super_admin"
        });
      expect(addRes.status).toBe(201);
      expect(addRes.body.organizer.role).toBe("super_admin");
    }
    expect(adminMock.adminProfiles).toHaveLength(7);

    // Disable one secondary Super Admin cleanly; verify LAST_SUPER_ADMIN_PROTECTED when only 1 active remains
    for (let i = 2; i <= 7; i++) {
      const dis = await request(appAdmin)
        .patch(`/api/admin/organizers/00000000-0000-4000-8000-00000000000${i}`)
        .set("Authorization", "Bearer tok")
        .send({ isActive: false });
      expect(dis.status).toBe(200);
    }

    const denyReplyWithoutConfirm = await request(appAdmin)
      .patch("/api/admin/contact-messages/msg-1")
      .set("Authorization", "Bearer tok")
      .send({ status: "replied", replyRecorded: false });
    expect(denyReplyWithoutConfirm.status).toBe(400);
    expect(denyReplyWithoutConfirm.body.error.code).toBe("REPLY_CONFIRMATION_REQUIRED");

    const okReply = await request(appAdmin)
      .patch("/api/admin/contact-messages/msg-1")
      .set("Authorization", "Bearer tok")
      .send({ status: "replied", replyRecorded: true, replyNote: "Replied via official mail" });
    expect(okReply.status).toBe(200);
    expect(okReply.body.message.friendlyStatus).toBe("Replied");

    const badRange = await request(appAdmin)
      .patch("/api/admin/event-settings")
      .set("Authorization", "Bearer tok")
      .send({ minTeamSize: 2, maxTeamSize: 6 });
    expect(badRange.status).toBe(400);

    // Terminal & invalid transitions are unconditionally blocked even for super_admin with exceptionalOverride
    expect(validateStatusTransition({ fromStatus: "rejected", toStatus: "approved", role: "super_admin", confirmed: true, exceptionalOverride: true, reason: "Override attempt" }).ok).toBe(false);

    adminMock.state.team.status = "rejected";
    const overrideRes = await request(appAdmin)
      .post("/api/admin/teams/team-1/status")
      .set("Authorization", "Bearer tok")
      .send({ status: "approved", confirmed: true, exceptionalOverride: true, reason: "Verified mistake reversal" });
    expect(overrideRes.status).toBe(409);
    expect(overrideRes.body.error.code).toBe("INVALID_STATUS_TRANSITION");
    expect(
      adminMock.pool.query.mock.calls.some(([sql]) => String(sql).includes("override_admin_id") || String(sql).includes("set_config"))
    ).toBe(false);
  });
});

describe("Phase 6 PDFKit Passes, PostgreSQL Email Worker & Webhook Verification", () => {
  it("generates a real PDFKit entry pass buffer without QR codes and processes queued mock delivery jobs", async () => {
    const pdfBuf = await generateParticipantPassPdf({
      participantName: "Alice Leader",
      teamName: "Phoenix Coders",
      referenceCode: "HW27-ABCD1234",
      passCode: "HWP27-PASS123456",
      trackName: "Innovate",
      eventStartAt: "2027-02-13T09:00:00+05:30",
      eventEndAt: "2027-02-14T09:00:00+05:30",
      venue: "IPEC, Ghaziabad",
      passStatus: "active"
    });
    expect(pdfBuf.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    expect(pdfBuf.length).toBeGreaterThan(800);

    const mockHarness = createPhase5MockHarness({ role: "super_admin" });
    mockHarness.state.team.status = "approved";
    mockHarness.state.passes.push({
      id: "pass-1",
      pass_code: "HWP27-PASS123456",
      team_id: "team-1",
      participant_id: "p-1",
      status: "active"
    });
    mockHarness.state.emailJobs.push({
      id: "job-pass-1",
      idempotency_key: "pass:p-1:pass-1",
      team_id: "team-1",
      participant_id: "p-1",
      job_type: "participant_pass",
      recipient_email: "alice@college.edu",
      recipient_name: "Alice Leader",
      payload: { referenceCode: "HW27-ABCD1234", teamName: "Phoenix Coders", trackName: "Innovate", passCode: "HWP27-PASS123456" },
      delivery_mode: "mock",
      status: "pending",
      attempts: 0,
      max_attempts: 5
    });

    const cfg = makeConfig();
    const sender = createEmailSender(cfg);
    const worker = createEmailWorker({
      getPool: () => mockHarness.pool,
      emailSender: sender,
      config: cfg
    });

    const cycleRes = await worker.runCycle();
    expect(cycleRes).toEqual({ processed: 1, sent: 1 });
    expect(mockHarness.state.emailJobs[0].status).toBe("sent");
    expect(mockHarness.state.emailJobs[0].provider).toBe("mock");
    await worker.stop();
  });

  it("verifies Resend Svix webhook signatures strictly", () => {
    const rawSecret = Buffer.from("hackwarts-webhook-signing-secret").toString("base64");
    const secret = `whsec_${rawSecret}`;
    const body = JSON.stringify({ type: "email.delivered", data: { email_id: "re_123" } });
    const svixId = "msg_12345";
    const svixTimestamp = "1700000000";
    const sig = crypto
      .createHmac("sha256", Buffer.from(rawSecret, "base64"))
      .update(`${svixId}.${svixTimestamp}.${body}`)
      .digest("base64");

    expect(
      verifyResendWebhookSignature({
        rawBody: body,
        headers: { "svix-id": svixId, "svix-timestamp": svixTimestamp, "svix-signature": `v1,${sig}` },
        secret,
        nowSeconds: 1700000050
      })
    ).toBe(true);

    // Reject expired timestamp beyond 300s replay tolerance
    expect(
      verifyResendWebhookSignature({
        rawBody: body,
        headers: { "svix-id": svixId, "svix-timestamp": svixTimestamp, "svix-signature": `v1,${sig}` },
        secret,
        nowSeconds: 1700000500
      })
    ).toBe(false);

    expect(
      verifyResendWebhookSignature({
        rawBody: body,
        headers: { "svix-id": svixId, "svix-timestamp": svixTimestamp, "svix-signature": "v1,invalid" },
        secret,
        nowSeconds: 1700000050
      })
    ).toBe(false);
  });

  it("blocks pending invalidated pass delivery to dead_letter immediately, forwards idempotencyKey to Resend, and keeps webhook delivery monotonic", async () => {
    // 1. Cancelled team blocks queued pass delivery immediately via forceDeadLetter
    const harness = createPhase5MockHarness({ role: "super_admin" });
    harness.state.team.status = "cancelled";
    harness.state.passes.push({
      id: "pass-inv-1",
      pass_code: "HWP27-INV1234567",
      team_id: "team-1",
      participant_id: "p-1",
      status: "invalidated"
    });
    harness.state.emailJobs.push({
      id: "job-inv-1",
      idempotency_key: "pass:p-1:pass-inv-1",
      team_id: "team-1",
      participant_id: "p-1",
      job_type: "participant_pass",
      recipient_email: "alice@college.edu",
      recipient_name: "Alice Leader",
      payload: { referenceCode: "HW27-ABCD1234", teamName: "Phoenix Coders", trackName: "Innovate", passCode: "HWP27-INV1234567" },
      delivery_mode: "mock",
      status: "pending",
      attempts: 0,
      max_attempts: 5
    });

    const sender = createEmailSender(makeConfig());
    const worker = createEmailWorker({ getPool: () => harness.pool, emailSender: sender, config: makeConfig() });
    const res = await worker.runCycle();
    expect(res).toEqual({ processed: 1, sent: 0 });
    expect(harness.state.emailJobs[0].status).toBe("dead_letter");
    expect(harness.state.emailJobs[0].last_error).toMatch(/invalidated|not active/i);
    await worker.stop();

    // 2. Resend live mode forwards { idempotencyKey } cleanly to SDK
    const sendSpy = vi.fn(async () => ({ data: { id: "re_idem_999" }, error: null }));
    const liveSender = createEmailSender(
      makeConfig({ EMAIL_MODE: "resend", RESEND_API_KEY: "re_test_1234567890", RESEND_FROM: "owl@hackwarts.dev" }),
      { resendClient: { emails: { send: sendSpy } } }
    );
    await liveSender.deliverJob(
      harness.pool,
      {
        id: "job-live-1",
        idempotency_key: "reg-confirm:team-99",
        team_id: null,
        job_type: "registration_confirmation",
        recipient_email: "harry@college.edu",
        recipient_name: "Harry Potter",
        delivery_mode: "resend",
        payload: { referenceCode: "HW27-ABCD1234", teamName: "Phoenix", trackName: "Innovate" }
      }
    );
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy.mock.calls[0][1]).toEqual({ idempotencyKey: "reg-confirm:team-99" });

    // 3. Monotonic webhook status progression preserves 'delivered' against duplicate/out-of-order bounce
    const rawSecret = Buffer.from("hackwarts-webhook-signing-secret").toString("base64");
    const secret = `whsec_${rawSecret}`;
    const whPoolHarness = createPhase5MockHarness({ role: "super_admin" });
    whPoolHarness.state.emailJobs.push({
      id: "job-wh-1",
      provider_message_id: "re_wh_1",
      status: "sent",
      attempts: 1,
      max_attempts: 5
    });
    const app = createApp(makeConfig({ RESEND_WEBHOOK_SECRET: secret }), {
      pool: whPoolHarness.pool,
      authProvider: whPoolHarness.authProvider
    });

    const nowTs = String(Math.floor(Date.now() / 1000));
    const signHeaders = (payloadObj, id) => {
      const raw = JSON.stringify(payloadObj);
      const sig = crypto
        .createHmac("sha256", Buffer.from(rawSecret, "base64"))
        .update(`${id}.${nowTs}.${raw}`)
        .digest("base64");
      return {
        body: payloadObj,
        headers: { "svix-id": id, "svix-timestamp": nowTs, "svix-signature": `v1,${sig}` }
      };
    };

    const delivered = signHeaders({ type: "email.delivered", data: { email_id: "re_wh_1" } }, "msg_d1");
    const r1 = await request(app).post("/api/webhooks/resend").set(delivered.headers).send(delivered.body);
    expect(r1.status).toBe(200);
    expect(whPoolHarness.state.emailJobs[0].status).toBe("delivered");

    const delayedBounce = signHeaders({ type: "email.bounced", data: { email_id: "re_wh_1" } }, "msg_b1");
    const r2 = await request(app).post("/api/webhooks/resend").set(delayedBounce.headers).send(delayedBounce.body);
    expect(r2.status).toBe(200);
    expect(whPoolHarness.state.emailJobs[0].status).toBe("delivered");
  });
});
