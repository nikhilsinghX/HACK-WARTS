import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";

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

function createOwlPostMockHarness({ role = "super_admin", unmigrated007 = false } = {}) {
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
      id: "10000000-0000-4000-8000-000000000001",
      sender_name: "Kiran Deshmukh",
      sender_email: "kiran.long.sponsor.contact@verylongorganizationexample.co.in",
      topic: "Sponsorship Inquiry",
      message_body: "We would like to sponsor a prize tier and mentor students <script>alert('xss')</script>.",
      status: "received",
      created_at: "2026-12-16T11:05:00.000Z",
      reply_note: null,
      replied_at: null,
      replied_by: null,
      archived_at: null,
      archived_by: null
    },
    {
      id: "10000000-0000-4000-8000-000000000002",
      sender_name: "Meera Joshi",
      sender_email: "meera@college.edu",
      topic: "Participant Question",
      message_body: "Historical question from before metadata tracking.",
      status: "replied",
      created_at: "2026-12-10T08:30:00.000Z",
      reply_note: null,
      replied_at: null,
      replied_by: null,
      archived_at: null,
      archived_by: null
    },
    {
      id: "10000000-0000-4000-8000-000000000003",
      sender_name: "Prof. Sen",
      sender_email: "sen@institute.org",
      topic: "Mentor / Judge Interest",
      message_body: "Happy to serve as a technical judge for the Automate track.",
      status: "archived",
      created_at: "2026-12-12T06:15:00.000Z",
      reply_note: "Confirmed via phone call",
      replied_at: "2026-12-12T09:00:00.000Z",
      replied_by: "22222222-2222-4222-8222-222222222222",
      archived_at: "2026-12-13T10:00:00.000Z",
      archived_by: "22222222-2222-4222-8222-222222222222"
    }
  ];

  const auditLogs = [];

  const pool = {
    query: vi.fn(async (sql, params = []) => {
      const s = String(sql).trim();
      if (s.includes("FROM hackwarts.admin_profiles")) {
        const hit = adminProfiles.find((a) => a.id === params[0] || a.email.toLowerCase() === String(params[0]).toLowerCase());
        return { rows: hit ? [hit] : [] };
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
        if (unmigrated007 && s.includes("cm.reply_note")) {
          const e = new Error('column cm.reply_note does not exist');
          e.code = "42703";
          throw e;
        }
        let filtered = [...contacts];
        // Parse optional params cleanly: if status param present vs search ILIKE %q%
        for (const p of params) {
          const ps = String(p);
          if (ps.startsWith("%") && ps.endsWith("%")) {
            const needle = ps.slice(1, -1).replace(/\\([%_\\])/g, "$1").toLowerCase();
            filtered = filtered.filter((c) =>
              [c.sender_name, c.sender_email, c.topic, c.message_body, c.reply_note || ""]
                .some((v) => String(v).toLowerCase().includes(needle))
            );
          } else if (["received", "replied", "archived"].includes(ps)) {
            filtered = filtered.filter((c) => c.status === ps);
          }
        }
        filtered.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        return {
          rows: filtered.map((c) => {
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

      if (s.startsWith("UPDATE hackwarts.contact_messages")) {
        if (unmigrated007 && s.includes("reply_note = $3")) {
          const e = new Error('column "reply_note" of relation "contact_messages" does not exist');
          e.code = "42703";
          throw e;
        }
        const msg = contacts.find((c) => c.id === params[0]);
        if (!msg) return { rows: [] };
        const nextStatus = params[1];
        if (s.includes("AND status <> 'replied'") && msg.status === "replied") {
          return { rows: [] };
        }
        msg.status = nextStatus;
        if (!unmigrated007) {
          if (nextStatus === "replied") {
            msg.reply_note = params[2];
            msg.replied_at = "2026-12-16T12:15:00.000Z";
            msg.replied_by = params[3];
          } else if (nextStatus === "archived") {
            msg.archived_at = msg.archived_at || "2026-12-16T12:20:00.000Z";
            msg.archived_by = msg.archived_by || params[2];
          }
        }
        return { rows: [{ ...msg }] };
      }

      if (s.startsWith("SELECT id, status FROM hackwarts.contact_messages WHERE id = $1")) {
        const msg = contacts.find((c) => c.id === params[0]);
        return { rows: msg ? [{ id: msg.id, status: msg.status }] : [] };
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
    })
  };

  const authProvider = {
    getUser: vi.fn(async () => ({ data: { user: { id: adminProfiles[0].id } }, error: null }))
  };

  return { pool, authProvider, contacts, auditLogs };
}

describe("Batch 3A — Owl Post Inquiries, Modal Confirmation, Timestamps & Search", () => {
  it("rejects unauthenticated and non-super_admin access, enforces CSRF, and validates query filters", async () => {
    const revHarness = createOwlPostMockHarness({ role: "reviewer" });
    const appRev = createApp(makeConfig(), { pool: revHarness.pool, authProvider: revHarness.authProvider });

    const unauth = await request(appRev).get("/api/admin/contact-messages");
    expect(unauth.status).toBe(401);

    const forbidden = await request(appRev)
      .get("/api/admin/contact-messages")
      .set("Authorization", "Bearer tok");
    expect(forbidden.status).toBe(403);

    const adminHarness = createOwlPostMockHarness({ role: "super_admin" });
    const appAdmin = createApp(makeConfig(), { pool: adminHarness.pool, authProvider: adminHarness.authProvider });

    const badFilter = await request(appAdmin)
      .get("/api/admin/contact-messages?status=invalid_state")
      .set("Authorization", "Bearer tok");
    expect(badFilter.status).toBe(400);

    // Browser cookie session without CSRF token is denied on PATCH
    const noCsrf = await request(appAdmin)
      .patch("/api/admin/contact-messages/10000000-0000-4000-8000-000000000001")
      .set("Cookie", ["hw_admin_session=fake"])
      .send({ status: "archived" });
    expect([401, 403]).toContain(noCsrf.status);
  });

  it("returns true database summary counts, supports case-insensitive search + combined filtering, and preserves historical attribution", async () => {
    const harness = createOwlPostMockHarness();
    const app = createApp(makeConfig(), { pool: harness.pool, authProvider: harness.authProvider });

    // All messages
    const allRes = await request(app).get("/api/admin/contact-messages").set("Authorization", "Bearer tok");
    expect(allRes.status).toBe(200);
    expect(allRes.body.counts).toEqual({ total: 3, newMessages: 1, replied: 1, archived: 1 });
    expect(allRes.body.messages).toHaveLength(3);
    expect(allRes.body.messages[1].id).toBe("10000000-0000-4000-8000-000000000003");
    expect(allRes.body.messages[1].replied_by_name).toBe("Bob CoLead");
    expect(allRes.body.messages[2].replied_at).toBeNull();

    // Combined status + case-insensitive search keeps real DB-wide counts accurate
    const searchRes = await request(app)
      .get("/api/admin/contact-messages?status=received&q=DESHMUKH")
      .set("Authorization", "Bearer tok");
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.messages).toHaveLength(1);
    expect(searchRes.body.messages[0].sender_name).toBe("Kiran Deshmukh");
    expect(searchRes.body.counts).toEqual({ total: 3, newMessages: 1, replied: 1, archived: 1 });

    // Search matching saved reply_note on historical archived message
    const noteSearch = await request(app)
      .get("/api/admin/contact-messages?q=phone%20call")
      .set("Authorization", "Bearer tok");
    expect(noteSearch.status).toBe(200);
    expect(noteSearch.body.messages).toHaveLength(1);
    expect(noteSearch.body.messages[0].id).toBe("10000000-0000-4000-8000-000000000003");
  });

  it("validates manual reply confirmation notes, blocks duplicate confirmation (409), attributes admin, and preserves reply data when archived", async () => {
    const harness = createOwlPostMockHarness();
    const app = createApp(makeConfig(), { pool: harness.pool, authProvider: harness.authProvider });
    const msgId = "10000000-0000-4000-8000-000000000001";

    const missingFlag = await request(app)
      .patch(`/api/admin/contact-messages/${msgId}`)
      .set("Authorization", "Bearer tok")
      .send({ status: "replied", replyRecorded: false, replyNote: "Replied externally" });
    expect(missingFlag.status).toBe(400);
    expect(missingFlag.body.error.code).toBe("REPLY_CONFIRMATION_REQUIRED");

    const shortNote = await request(app)
      .patch(`/api/admin/contact-messages/${msgId}`)
      .set("Authorization", "Bearer tok")
      .send({ status: "replied", replyRecorded: true, replyNote: "ok" });
    expect(shortNote.status).toBe(400);
    expect(shortNote.body.error.code).toBe("VALIDATION_ERROR");

    // Confirm reply cleanly
    const okRes = await request(app)
      .patch(`/api/admin/contact-messages/${msgId}`)
      .set("Authorization", "Bearer tok")
      .send({ status: "replied", replyRecorded: true, replyNote: "Sent official sponsor brochure via Gmail" });
    expect(okRes.status).toBe(200);
    expect(okRes.body.message.status).toBe("replied");
    expect(okRes.body.message.friendlyStatus).toBe("Replied");
    expect(okRes.body.message.reply_note).toBe("Sent official sponsor brochure via Gmail");
    expect(okRes.body.message.replied_at).toBeTruthy();
    expect(okRes.body.message.replied_by).toBe("11111111-1111-4111-8111-111111111111");
    expect(okRes.body.message.replied_by_name).toBe("Alice Headmaster");
    expect(harness.auditLogs.some((a) => a.action === "contact.status_updated" && a.summary.hasReplyNote)).toBe(true);

    // Duplicate confirm attempt rejected with 409 ALREADY_REPLIED
    const dupRes = await request(app)
      .patch(`/api/admin/contact-messages/${msgId}`)
      .set("Authorization", "Bearer tok")
      .send({ status: "replied", replyRecorded: true, replyNote: "Second accidental click" });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe("ALREADY_REPLIED");

    // Archive replied inquiry -> preserves previous reply note, replied_at, and replied_by!
    const arcRes = await request(app)
      .patch(`/api/admin/contact-messages/${msgId}`)
      .set("Authorization", "Bearer tok")
      .send({ status: "archived" });
    expect(arcRes.status).toBe(200);
    expect(arcRes.body.message.status).toBe("archived");
    expect(arcRes.body.message.archived_at).toBeTruthy();
    expect(arcRes.body.message.archived_by_name).toBe("Alice Headmaster");
    expect(arcRes.body.message.reply_note).toBe("Sent official sponsor brochure via Gmail");
    expect(arcRes.body.message.replied_at).toBeTruthy();
    expect(arcRes.body.message.replied_by).toBe("11111111-1111-4111-8111-111111111111");

    // Not found returns 404
    const notFound = await request(app)
      .patch("/api/admin/contact-messages/99999999-9999-4999-8999-999999999999")
      .set("Authorization", "Bearer tok")
      .send({ status: "archived" });
    expect(notFound.status).toBe(404);
  });

  it("degrades gracefully if PostgreSQL throws 42703 before migration 007 is applied, and ships valid additive migration 007", async () => {
    const legacyHarness = createOwlPostMockHarness({ unmigrated007: true });
    const appLegacy = createApp(makeConfig(), { pool: legacyHarness.pool, authProvider: legacyHarness.authProvider });

    const listLegacy = await request(appLegacy).get("/api/admin/contact-messages").set("Authorization", "Bearer tok");
    expect(listLegacy.status).toBe(200);
    expect(listLegacy.body.messages).toHaveLength(3);

    const migPath = path.join(PROJECT_ROOT, "backend/src/database/migrations/007_owl_post_metadata.sql");
    expect(fs.existsSync(migPath)).toBe(true);
    const migSql = fs.readFileSync(migPath, "utf8");
    expect(migSql).toContain("ADD COLUMN IF NOT EXISTS reply_note TEXT");
    expect(migSql).toContain("replied_at TIMESTAMPTZ");
    expect(migSql).toContain("replied_by UUID REFERENCES hackwarts.admin_profiles(id)");
    expect(migSql).toContain("archived_at TIMESTAMPTZ");
    expect(migSql).toContain("GRANT UPDATE (status, reply_note, replied_at, replied_by, archived_at, archived_by)");
    expect(migSql).not.toMatch(/\bDELETE\s+FROM\b|\bTRUNCATE\b/i);
  });

  it("replaces browser prompt() with accessible modal & safe textContent rendering in frontend Owl Post code", () => {
    const html = fs.readFileSync(path.join(PROJECT_ROOT, "admin.html"), "utf8");
    const js = fs.readFileSync(path.join(PROJECT_ROOT, "js/admin.js"), "utf8");

    expect(html).toContain('id="adm-reply-modal"');
    expect(html).toContain("Confirm External Reply");
    expect(html).toContain("Use this option only if you have already replied to this inquiry outside the dashboard.");
    expect(html).toContain('id="f-contact-q"');
    expect(html).toContain('id="cnt-contact-total"');

    expect(js).not.toMatch(/window\.prompt\s*\(/);
    expect(js).not.toMatch(/\.innerHTML\s*=/);
    expect(js).toContain("Asia/Kolkata");
    expect(js).toContain("Not recorded (historical)");
  });
});
