import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { createEmailSender, renderInquiryReplyEmail } from "../src/services/email.service.js";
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

function createDirectReplyMockHarness({ role = "super_admin", missing008 = false } = {}) {
  let activeAdminId = "11111111-1111-4111-8111-111111111111";
  const adminProfiles = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      email: "alice.admin@hackwarts.dev",
      display_name: "Alice Headmaster",
      role,
      is_active: true
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      email: "bob.admin@hackwarts.dev",
      display_name: "Bob CoLead",
      role: "super_admin",
      is_active: true
    }
  ];

  const contacts = [
    {
      id: "30000000-0000-4000-8000-000000000001",
      sender_name: "Diya <script>alert(1)</script> Nair",
      sender_email: "diya.real@college.edu",
      topic: "General Inquiry",
      message_body: "Do participants need to bring their own hardware?",
      status: "received",
      created_at: "2026-12-16T08:00:00.000Z",
      reply_note: null,
      replied_at: null,
      replied_by: null,
      archived_at: null,
      archived_by: null
    },
    {
      id: "30000000-0000-4000-8000-000000000002",
      sender_name: "Archived Sender",
      sender_email: "archived@college.edu",
      topic: "Sponsorship Inquiry",
      message_body: "Old inquiry already closed.",
      status: "archived",
      created_at: "2026-12-05T08:00:00.000Z",
      reply_note: null,
      replied_at: null,
      replied_by: null,
      archived_at: "2026-12-06T09:00:00.000Z",
      archived_by: "11111111-1111-4111-8111-111111111111"
    }
  ];

  const emailJobs = [];
  const replies = [];
  const auditLogs = [];

  let txSnapshot = null;

  const queryImpl = async (sql, params = []) => {
    const s = String(sql).trim();
    if (s === "BEGIN") {
      txSnapshot = JSON.stringify({ contacts, emailJobs, replies });
      return { rows: [] };
    }
    if (s === "COMMIT") {
      txSnapshot = null;
      return { rows: [] };
    }
    if (s === "ROLLBACK") {
      if (txSnapshot) {
        const prev = JSON.parse(txSnapshot);
        contacts.splice(0, contacts.length, ...prev.contacts);
        emailJobs.splice(0, emailJobs.length, ...prev.emailJobs);
        replies.splice(0, replies.length, ...prev.replies);
        txSnapshot = null;
      }
      return { rows: [] };
    }

    if (s.includes("FROM hackwarts.admin_profiles")) {
      const hit = adminProfiles.find((a) => a.id === params[0] || a.email.toLowerCase() === String(params[0]).toLowerCase());
      return { rows: hit ? [hit] : [] };
    }

    if (s.includes("FROM hackwarts.contact_messages") && s.includes("FOR UPDATE")) {
      const hit = contacts.find((c) => c.id === params[0]);
      return { rows: hit ? [{ ...hit }] : [] };
    }

    if (s.includes("FROM hackwarts.contact_message_replies r") && s.includes("r.client_request_id = $2")) {
      if (missing008) {
        const e = new Error('relation "hackwarts.contact_message_replies" does not exist');
        e.code = "42P01";
        throw e;
      }
      const rep = replies.find((r) => r.contact_message_id === params[0] && r.client_request_id === params[1]);
      if (!rep) return { rows: [] };
      const ej = emailJobs.find((j) => j.id === rep.email_job_id);
      return {
        rows: [
          {
            ...rep,
            job_status: ej?.status ?? null,
            provider: ej?.provider ?? null,
            provider_message_id: ej?.provider_message_id ?? null,
            attempts: ej?.attempts ?? 0,
            max_attempts: ej?.max_attempts ?? 5,
            last_error: ej?.last_error ?? null,
            sent_at: ej?.sent_at ?? null,
            delivered_at: ej?.delivered_at ?? null
          }
        ]
      };
    }

    if (s.includes("FROM hackwarts.contact_message_replies r") && s.includes("ej.status IN ('pending', 'processing')")) {
      if (missing008) {
        const e = new Error('relation "hackwarts.contact_message_replies" does not exist');
        e.code = "42P01";
        throw e;
      }
      const hit = replies.find((r) => {
        if (r.contact_message_id !== params[0]) return false;
        const ej = emailJobs.find((j) => j.id === r.email_job_id);
        return ej && (ej.status === "pending" || ej.status === "processing");
      });
      if (!hit) return { rows: [] };
      const ej = emailJobs.find((j) => j.id === hit.email_job_id);
      return { rows: [{ id: hit.id, email_job_id: ej.id, status: ej.status }] };
    }

    if (s.startsWith("INSERT INTO hackwarts.email_jobs")) {
      if (missing008) {
        const e = new Error('new row for relation "email_jobs" violates check constraint "email_jobs_job_type_check"');
        e.code = "23514";
        throw e;
      }
      const job = {
        id: `40000000-0000-4000-8000-${String(emailJobs.length + 1).padStart(12, "0")}`,
        idempotency_key: params[0],
        team_id: null,
        participant_id: null,
        job_type: "inquiry_reply",
        recipient_email: params[1],
        recipient_name: params[2],
        payload: JSON.parse(params[3]),
        status: "pending",
        attempts: 0,
        max_attempts: 5,
        next_attempt_at: new Date().toISOString(),
        provider: params[4] || null,
        delivery_mode: params[4] || "mock",
        provider_message_id: null,
        last_error: null,
        sent_at: null,
        delivered_at: null,
        created_at: new Date().toISOString()
      };
      emailJobs.push(job);
      return { rows: [{ ...job }] };
    }

    if (s.startsWith("INSERT INTO hackwarts.contact_message_replies")) {
      if (missing008) {
        const e = new Error('relation "hackwarts.contact_message_replies" does not exist');
        e.code = "42P01";
        throw e;
      }
      const hasJob = params.length >= 6;
      const rep = {
        id: `50000000-0000-4000-8000-${String(replies.length + 1).padStart(12, "0")}`,
        contact_message_id: params[0],
        admin_id: params[1],
        email_job_id: hasJob ? params[2] : null,
        reply_method: hasJob ? "direct_email" : "external_confirmation",
        subject: hasJob ? params[3] : null,
        body: hasJob ? params[4] : params[2],
        client_request_id: hasJob ? params[5] : null,
        created_at: new Date().toISOString()
      };
      replies.push(rep);
      return { rows: [{ ...rep }] };
    }

    if (s.includes("COUNT(*) FILTER (WHERE status = 'received')") && s.includes("FROM hackwarts.contact_messages")) {
      return {
        rows: [
          {
            total: contacts.length,
            new_messages: contacts.filter((c) => c.status === "received").length,
            replied: contacts.filter((c) => c.status === "replied").length,
            archived: contacts.filter((c) => c.status === "archived").length
          }
        ]
      };
    }

    if (s.includes("FROM hackwarts.contact_messages cm")) {
      return {
        rows: [...contacts]
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .map((c) => {
            const rep = adminProfiles.find((a) => a.id === c.replied_by);
            const arc = adminProfiles.find((a) => a.id === c.archived_by);
            return {
              ...c,
              replied_by_name: rep?.display_name ?? null,
              replied_by_email: rep?.email ?? null,
              archived_by_name: arc?.display_name ?? null,
              archived_by_email: arc?.email ?? null
            };
          })
      };
    }

    if (s.includes("FROM hackwarts.contact_message_replies r") && s.includes("ANY($1::uuid[])")) {
      if (missing008) {
        const e = new Error('relation "hackwarts.contact_message_replies" does not exist');
        e.code = "42P01";
        throw e;
      }
      const ids = new Set(params[0] || []);
      return {
        rows: replies
          .filter((r) => ids.has(r.contact_message_id))
          .reverse()
          .map((r) => {
            const ap = adminProfiles.find((a) => a.id === r.admin_id);
            const ej = emailJobs.find((j) => j.id === r.email_job_id);
            return {
              ...r,
              admin_name: ap?.display_name ?? null,
              admin_email: ap?.email ?? null,
              job_status: ej?.status ?? null,
              provider: ej?.provider ?? null,
              provider_message_id: ej?.provider_message_id ?? null,
              attempts: ej?.attempts ?? 0,
              max_attempts: ej?.max_attempts ?? 5,
              last_error: ej?.last_error ?? null,
              sent_at: ej?.sent_at ?? null,
              delivered_at: ej?.delivered_at ?? null
            };
          })
      };
    }

    // Email worker claim / mark sent / mark failed / webhook / retry
    if (s.includes("UPDATE hackwarts.email_jobs j") && s.includes("FOR UPDATE SKIP LOCKED")) {
      const due = emailJobs.filter((j) => (j.status === "pending" || j.status === "failed") && j.attempts < j.max_attempts);
      const picked = due.slice(0, params[0] || 5);
      for (const j of picked) {
        j.status = "processing";
        j.attempts += 1;
      }
      return { rows: picked.map((j) => ({ ...j })) };
    }

    if (s.startsWith("UPDATE hackwarts.email_jobs") && s.includes("status = 'sent'")) {
      const j = emailJobs.find((x) => x.id === params[0]);
      if (!j) return { rows: [] };
      j.status = "sent";
      j.provider = params[1];
      j.provider_message_id = params[2];
      j.sent_at = new Date().toISOString();
      j.last_error = null;
      return { rows: [{ id: j.id, job_type: j.job_type, payload: j.payload }] };
    }

    if (s.startsWith("UPDATE hackwarts.email_jobs") && s.includes("last_error = $4")) {
      const j = emailJobs.find((x) => x.id === params[0]);
      if (!j) return { rows: [] };
      j.status = params[1];
      j.last_error = params[3];
      return { rows: [] };
    }

    if (s.includes("FROM hackwarts.email_jobs") && s.includes("WHERE id = $1") && s.includes("FOR UPDATE")) {
      const j = emailJobs.find((x) => x.id === params[0]);
      return { rows: j ? [{ ...j }] : [] };
    }

    if (s.startsWith("UPDATE hackwarts.email_jobs") && s.includes("status = 'pending'") && s.includes("status IN ('failed', 'dead_letter')")) {
      const j = emailJobs.find((x) => x.id === params[0] && (x.status === "failed" || x.status === "dead_letter"));
      if (!j) return { rows: [] };
      j.status = "pending";
      return { rows: [{ id: j.id, job_type: j.job_type, status: j.status, attempts: j.attempts, payload: j.payload }] };
    }

    if (s.startsWith("UPDATE hackwarts.email_jobs") && s.includes("WHERE provider_message_id = $1")) {
      const j = emailJobs.find((x) => x.provider_message_id === params[0]);
      if (!j) return { rows: [] };
      const target = params[1];
      if (j.status !== "delivered") {
        j.status = target;
        if (target === "delivered") j.delivered_at = new Date().toISOString();
      }
      return { rows: [{ id: j.id, status: j.status, job_type: j.job_type, payload: j.payload }] };
    }

    if (s.includes("UPDATE hackwarts.contact_messages") && s.includes("status = CASE WHEN status = 'archived'")) {
      const c = contacts.find((x) => x.id === params[0]);
      if (c && c.status !== "archived") {
        c.status = "replied";
        c.replied_at = new Date().toISOString();
        c.replied_by = c.replied_by || params[1];
        c.reply_note = c.reply_note || params[2];
      }
      return { rows: [] };
    }

    if (s.startsWith("UPDATE hackwarts.contact_messages")) {
      const c = contacts.find((x) => x.id === params[0]);
      if (!c) return { rows: [] };
      if (s.includes("AND status <> 'replied'") && c.status === "replied") return { rows: [] };
      c.status = params[1];
      if (params[1] === "replied") {
        c.reply_note = params[2];
        c.replied_at = new Date().toISOString();
        c.replied_by = params[3];
      }
      return { rows: [{ ...c }] };
    }

    if (s.startsWith("INSERT INTO hackwarts.audit_logs")) {
      auditLogs.push({
        actorAdminId: params[0],
        action: params[1],
        targetType: params[2],
        targetId: params[3],
        summary: JSON.parse(params[4])
      });
      return { rows: [] };
    }

    return { rows: [] };
  };

  const pool = {
    query: vi.fn(queryImpl),
    connect: vi.fn(async () => ({
      query: vi.fn(queryImpl),
      release: vi.fn()
    }))
  };

  const authProvider = {
    getUser: vi.fn(async () => ({ data: { user: { id: activeAdminId } }, error: null }))
  };

  return {
    pool,
    authProvider,
    contacts,
    emailJobs,
    replies,
    auditLogs,
    setActiveAdmin(id) {
      activeAdminId = id;
    }
  };
}

describe("Batch 3B — Direct Email Replies, Safe Template, Mock Queue & Reply History", () => {
  it("builds safe HTML + plain-text inquiry reply template escaping XSS payloads and header injection", () => {
    const out = renderInquiryReplyEmail({
      recipientName: 'Riya <script>alert(1)</script> & "Friends"',
      topic: "General Inquiry",
      subject: "Re: Hackwarts\r\nBcc: attacker@evil.com — Update",
      replyBody: "Yes, bring your laptop.\n\nWatch out for <img src=x onerror=alert(9)>!"
    });

    expect(out.subject).not.toMatch(/[\r\n]/);
    expect(out.text).toContain("Dear Riya");
    expect(out.text).toContain("Warm regards,\nHackwarts Organizing Team\nHackSphere");
    expect(out.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(out.html).toContain("&lt;img src=x onerror=alert(9)&gt;");
    expect(out.html).not.toContain("<script>");
    expect(out.html).toContain("HACKWARTS");
    expect(out.html).toContain("HackSphere");
  });

  it("enforces super_admin RBAC, CSRF, relay/recipient protection, header-injection checks & archived blocking", async () => {
    const revHarness = createDirectReplyMockHarness({ role: "reviewer" });
    const appRev = createApp(makeConfig(), { pool: revHarness.pool, authProvider: revHarness.authProvider });
    const msgId = "30000000-0000-4000-8000-000000000001";

    const unauth = await request(appRev).post(`/api/admin/contact-messages/${msgId}/reply`).send({
      subject: "Re: Hackwarts",
      message: "Valid response body"
    });
    expect(unauth.status).toBe(401);

    const revDenied = await request(appRev)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({ subject: "Re: Hackwarts", message: "Valid response body" });
    expect(revDenied.status).toBe(403);

    const h = createDirectReplyMockHarness({ role: "super_admin" });
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });

    // CSRF cookie enforcement without header
    const csrfBlocked = await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Cookie", ["hw_admin_session=fake"])
      .send({ subject: "Re: Hackwarts", message: "Valid response body" });
    expect([401, 403]).toContain(csrfBlocked.status);

    // Reject client-supplied recipient override (arbitrary relay attack)
    const relayAttempt = await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({
        recipientEmail: "attacker@evil.com",
        subject: "Re: Hackwarts — General Inquiry",
        message: "Relay attempt"
      });
    expect(relayAttempt.status).toBe(400);
    expect(relayAttempt.body.error.code).toBe("RECIPIENT_OVERRIDE_FORBIDDEN");

    // Reject CR/LF header injection in subject
    const headerInj = await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({
        subject: "Re: Hackwarts\r\nBcc: evil@example.com",
        message: "Please see details below."
      });
    expect(headerInj.status).toBe(400);
    expect(headerInj.body.error.code).toBe("VALIDATION_ERROR");

    // Reject blank / short reply message
    const shortMsg = await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({ subject: "Re: Hackwarts", message: "hi" });
    expect(shortMsg.status).toBe(400);

    // Block replies to archived inquiry
    const archivedReply = await request(app)
      .post("/api/admin/contact-messages/30000000-0000-4000-8000-000000000002/reply")
      .set("Authorization", "Bearer tok")
      .send({ subject: "Re: Hackwarts", message: "Valid follow-up attempt" });
    expect(archivedReply.status).toBe(409);
    expect(archivedReply.body.error.code).toBe("ARCHIVED_INQUIRY_BLOCKED");
  });

  it("queues direct replies atomically using DB recipient, handles idempotency/concurrency, and processes cleanly via isolated mock worker", async () => {
    const h = createDirectReplyMockHarness();
    const cfg = makeConfig({ EMAIL_MODE: "mock", EMAIL_WORKER_ENABLED: "false" });
    const app = createApp(cfg, { pool: h.pool, authProvider: h.authProvider });
    const msgId = "30000000-0000-4000-8000-000000000001";

    const sendRes = await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({
        subject: "Re: Hackwarts — General Inquiry",
        message: "Please bring your laptop, charger, and college photo ID.",
        clientRequestId: "req-unique-1"
      });
    expect(sendRes.status).toBe(202);
    expect(sendRes.body.simulatedMode).toBe(true);
    expect(sendRes.body.reply.job_status).toBe("pending");
    expect(sendRes.body.inquiryStatus).toBe("received");
    // DB status must stay 'received' until processed by worker!
    expect(h.contacts[0].status).toBe("received");
    expect(h.emailJobs).toHaveLength(1);
    expect(h.emailJobs[0].recipient_email).toBe("diya.real@college.edu");
    expect(h.emailJobs[0].job_type).toBe("inquiry_reply");

    // Idempotent replay with same clientRequestId & payload returns 200 without duplicating queue job
    const replayRes = await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({
        subject: "Re: Hackwarts — General Inquiry",
        message: "Please bring your laptop, charger, and college photo ID.",
        clientRequestId: "req-unique-1"
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotentReplay).toBe(true);
    expect(h.emailJobs).toHaveLength(1);

    // Concurrent/duplicate submission while first is still pending returns 409 DUPLICATE_REPLY_IN_FLIGHT
    const dupRes = await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({
        subject: "Re: Hackwarts — General Inquiry",
        message: "Duplicate rapid click attempt.",
        clientRequestId: "req-unique-2"
      });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe("DUPLICATE_REPLY_IN_FLIGHT");

    // Run isolated mock worker -> transitions job to 'sent' (provider='mock') and marks inquiry 'replied'
    const sender = createEmailSender(cfg);
    const worker = createEmailWorker({ getPool: () => h.pool, emailSender: sender, config: cfg });
    const cycle1 = await worker.runCycle();
    expect(cycle1).toEqual({ processed: 1, sent: 1 });
    expect(h.emailJobs[0].status).toBe("sent");
    expect(h.emailJobs[0].provider).toBe("mock");
    expect(h.contacts[0].status).toBe("replied");
    expect(h.auditLogs.some((a) => a.action === "inquiry_reply.simulated")).toBe(true);

    // Audit log must not dump full raw message body or credentials
    for (const entry of h.auditLogs) {
      const ser = JSON.stringify(entry);
      expect(ser).not.toContain("test-session-secret");
      expect(ser).not.toContain("Please bring your laptop");
    }

    // Second Super Admin sends a legitimate follow-up reply -> attributed independently in Reply History
    h.setActiveAdmin("22222222-2222-4222-8222-222222222222");
    const followRes = await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({
        subject: "Re: Hackwarts — Hardware Power Strip Update",
        message: "Power strips will be provided at all tables.",
        clientRequestId: "req-followup-bob"
      });
    expect(followRes.status).toBe(202);
    await worker.runCycle();

    const listRes = await request(app).get("/api/admin/contact-messages").set("Authorization", "Bearer tok");
    expect(listRes.status).toBe(200);
    const targetMsg = listRes.body.messages.find((m) => m.id === msgId);
    expect(targetMsg.replies).toHaveLength(2);
    expect(targetMsg.replies.map((r) => r.admin_name).sort()).toEqual(["Alice Headmaster", "Bob CoLead"]);
    await worker.stop();
  });

  it("does not mark inquiry as replied on failed initial attempt, supports safe retries & Resend webhook delivery updates", async () => {
    const h = createDirectReplyMockHarness();
    const rawSecret = Buffer.from("hackwarts-webhook-signing-secret").toString("base64");
    const webhookSecret = `whsec_${rawSecret}`;
    const mockResendSdk = {
      emails: { send: vi.fn(async () => ({ data: { id: "re_inquiry_999" }, error: null })) }
    };
    const liveLikeCfg = makeConfig({ EMAIL_MODE: "resend", RESEND_API_KEY: "re_test_1234567890", RESEND_FROM: "owl@hackwarts.dev", RESEND_WEBHOOK_SECRET: webhookSecret });
    const app = createApp(liveLikeCfg, { pool: h.pool, authProvider: h.authProvider });
    const msgId = "30000000-0000-4000-8000-000000000001";

    await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({
        subject: "Re: Hackwarts — General Inquiry",
        message: "Initial reply that will encounter a temporary outage.",
        clientRequestId: "req-fail-retry-1"
      });

    // Simulate failed worker delivery attempt
    const failingSender = { deliverJob: vi.fn(async () => { throw new Error("Simulated provider 503 outage"); }) };
    const failWorker = createEmailWorker({ getPool: () => h.pool, emailSender: failingSender, config: liveLikeCfg });
    const failCycle = await failWorker.runCycle();
    expect(failCycle).toEqual({ processed: 1, sent: 0 });
    expect(h.emailJobs[0].status).toBe("failed");
    expect(h.emailJobs[0].last_error).toContain("Simulated provider 503");
    // Inquiry MUST still remain 'received'!
    expect(h.contacts[0].status).toBe("received");
    expect(h.auditLogs.some((a) => a.action === "inquiry_reply.failed")).toBe(true);
    await failWorker.stop();

    // Retry cleanly via Admin API + succeed using Resend mock client (testing webhook 'delivered' too!)
    const retryRes = await request(app)
      .post(`/api/admin/email-jobs/${h.emailJobs[0].id}/retry`)
      .set("Authorization", "Bearer tok");
    expect(retryRes.status).toBe(200);
    expect(h.auditLogs.some((a) => a.action === "inquiry_reply.retried")).toBe(true);

    const okWorker = createEmailWorker({
      getPool: () => h.pool,
      emailSender: createEmailSender(liveLikeCfg, { resendClient: mockResendSdk }),
      config: liveLikeCfg
    });
    const okCycle = await okWorker.runCycle();
    expect(okCycle).toEqual({ processed: 1, sent: 1 });
    expect(h.contacts[0].status).toBe("replied");
    expect(h.emailJobs[0].provider_message_id).toBe("re_inquiry_999");

    // Signed webhook delivers confirmation
    const nowTs = String(Math.floor(Date.now() / 1000));
    const svixId = "msg_inq_delivered_1";
    const whPayload = { type: "email.delivered", data: { email_id: "re_inquiry_999" } };
    const sig = crypto
      .createHmac("sha256", Buffer.from(rawSecret, "base64"))
      .update(`${svixId}.${nowTs}.${JSON.stringify(whPayload)}`)
      .digest("base64");
    const whRes = await request(app)
      .post("/api/webhooks/resend")
      .set({ "svix-id": svixId, "svix-timestamp": nowTs, "svix-signature": `v1,${sig}` })
      .send(whPayload);
    expect(whRes.status).toBe(200);
    expect(h.emailJobs[0].status).toBe("delivered");
    expect(h.auditLogs.some((a) => a.action === "inquiry_reply.delivered")).toBe(true);
    await okWorker.stop();
  });

  it("refuses direct reply cleanly with 503 MIGRATION_008_REQUIRED when migration 008 is pending while keeping Owl Post GET functional", async () => {
    const h = createDirectReplyMockHarness({ missing008: true });
    const app = createApp(makeConfig(), { pool: h.pool, authProvider: h.authProvider });
    const msgId = "30000000-0000-4000-8000-000000000001";

    // Existing GET Owl Post still works with empty replies array
    const listRes = await request(app).get("/api/admin/contact-messages").set("Authorization", "Bearer tok");
    expect(listRes.status).toBe(200);
    expect(listRes.body.messages).toHaveLength(2);
    expect(listRes.body.messages[0].replies).toEqual([]);

    // Direct reply refuses explicitly instead of pretending success
    const postRes = await request(app)
      .post(`/api/admin/contact-messages/${msgId}/reply`)
      .set("Authorization", "Bearer tok")
      .send({ subject: "Re: Hackwarts", message: "Should fail cleanly without migration 008." });
    expect(postRes.status).toBe(503);
    expect(postRes.body.error.code).toBe("MIGRATION_008_REQUIRED");
  });

  it("ships additive forward-only migration 008 and safe frontend composer controls", () => {
    const migSql = fs.readFileSync(
      path.join(PROJECT_ROOT, "backend/src/database/migrations/008_owl_post_direct_replies.sql"),
      "utf8"
    );
    expect(migSql).toContain("'inquiry_reply'");
    expect(migSql).toContain("CREATE TABLE IF NOT EXISTS hackwarts.contact_message_replies");
    expect(migSql).toContain("GRANT SELECT, INSERT ON TABLE hackwarts.contact_message_replies TO hackwarts_app");
    expect(migSql).toContain("ENABLE ROW LEVEL SECURITY");

    const html = fs.readFileSync(path.join(PROJECT_ROOT, "admin.html"), "utf8");
    const js = fs.readFileSync(path.join(PROJECT_ROOT, "js/admin.js"), "utf8");
    expect(html).toContain('id="adm-composer-modal"');
    expect(html).toContain('id="cm-preview-toggle"');
    expect(html).toContain('id="cm-discard-bar"');
    expect(js).toContain("Confirm External Reply");
    expect(js).toContain("Reply History (");
  });
});
