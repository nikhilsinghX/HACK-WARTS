import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { createEmailSender } from "../src/services/email.service.js";
import { createEmailWorker } from "../src/services/emailWorker.js";

function makeConfig() {
  return parseEnv({
    NODE_ENV: "test",
    CORS_ORIGINS: "http://localhost:5000",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgresql://hackwarts_app:pass@pooler.example.com:5432/postgres",
    ADMIN_SESSION_SECRET: "e2e-test-session-secret-minimum-32-chars!!",
    EMAIL_MODE: "mock"
  });
}

function createFullE2EMock() {
  const admin = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    email: "council@hacksphere.org",
    display_name: "Council Head",
    role: "super_admin",
    is_active: true,
    created_at: "2026-12-15T00:00:00Z"
  };

  const db = {
    sessions: new Map(),
    teams: [],
    participants: [],
    consents: [],
    history: [],
    idempotency: new Map(),
    passes: [],
    emailJobs: [],
    auditLogs: []
  };

  let txSnapshot = null;
  let passCounter = 0;

  const client = {
    query: vi.fn(async (sql, params = []) => {
      const s = sql.trim();
      if (s === "BEGIN") { txSnapshot = structuredClone({ ...db, sessions: [...db.sessions], idempotency: [...db.idempotency] }); return { rows: [] }; }
      if (s === "COMMIT") { txSnapshot = null; return { rows: [] }; }
      if (s === "ROLLBACK") {
        if (txSnapshot) {
          db.teams = txSnapshot.teams;
          db.participants = txSnapshot.participants;
          db.consents = txSnapshot.consents;
          db.history = txSnapshot.history;
          db.passes = txSnapshot.passes;
          db.emailJobs = txSnapshot.emailJobs;
          db.auditLogs = txSnapshot.auditLogs;
          db.sessions = new Map(txSnapshot.sessions);
          db.idempotency = new Map(txSnapshot.idempotency);
          txSnapshot = null;
        }
        return { rows: [] };
      }
      if (s.startsWith("SAVEPOINT") || s.startsWith("RELEASE SAVEPOINT")) return { rows: [] };

      if (s.includes("FROM hackwarts.registration_idempotency")) {
        const hit = db.idempotency.get(params[0]);
        return { rows: hit ? [hit] : [] };
      }
      if (s.includes("FROM hackwarts.participant_passes pp")) {
        const pp = db.passes.find((x) => x.participant_id === params[0] && x.team_id === params[1]);
        const part = db.participants.find((x) => x.id === params[0]);
        const team = db.teams.find((x) => x.id === params[1]);
        return {
          rows: pp && part && team ? [{
            pass_id: pp.id, pass_code: pp.pass_code, pass_status: pp.status,
            participant_name: part.full_name, team_name: team.team_name,
            reference_code: team.reference_code, team_status: team.status, track_name: "Innovate",
            event_name: "Hackwarts", organizer: "HackSphere", venue: "IPEC, Ghaziabad",
            timezone: "Asia/Kolkata", event_start_at: "2027-02-13T09:00:00+05:30", event_end_at: "2027-02-14T09:00:00+05:30"
          }] : []
        };
      }
      if (s.includes("FROM hackwarts.event_settings")) {
        return {
          rows: [{
            id: 1, event_name: "Hackwarts", organizer: "HackSphere", venue: "IPEC, Ghaziabad",
            reg_open: true, min_team_size: 3, max_team_size: 5,
            reg_deadline_at: "2027-01-30T23:59:00+05:30", event_start_at: "2027-02-13T09:00:00+05:30",
            event_end_at: "2027-02-14T09:00:00+05:30", timezone: "Asia/Kolkata", consent_policy_version: "1.0"
          }]
        };
      }
      if (s.includes("FROM hackwarts.tracks")) {
        return { rows: [{ id: "trk-1", slug: "innovate", name: "Innovate", house: "green", description: "Open Innovation", display_order: 1 }] };
      }
      if (s.includes("FROM hackwarts.teams") && s.includes("LOWER(team_name)")) {
        return { rows: [] };
      }
      if (s.includes("FROM hackwarts.participants") && s.includes("ANY($1::text[])")) {
        return { rows: [] };
      }
      if (s.startsWith("INSERT INTO hackwarts.teams")) {
        const row = {
          id: "team-e2e-1", reference_code: params[0], client_token: params[1],
          team_name: params[2], track_id: params[3], team_size: params[4], status: "submitted",
          submitted_at: "2026-12-15T12:00:00Z"
        };
        db.teams.push(row);
        return { rows: [row] };
      }
      if (s.startsWith("INSERT INTO hackwarts.participants")) {
        const row = params.length === 6
          ? { id: `part-${db.participants.length + 1}`, team_id: params[0], member_position: 1, is_leader: true, full_name: params[1], email: params[2], college: params[3], course: params[4], year_of_study: params[5], is_active: true }
          : { id: `part-${db.participants.length + 1}`, team_id: params[0], member_position: params[1], is_leader: false, full_name: params[2], email: params[3], is_active: true };
        db.participants.push(row);
        return { rows: [row] };
      }
      if (s.startsWith("INSERT INTO hackwarts.consent_records")) {
        db.consents.push({ team_id: params[0], policy_version: params[1], accepted: true });
        return { rows: [] };
      }
      if (s.startsWith("INSERT INTO hackwarts.registration_status_history")) {
        db.history.push({ team_id: params[0], from_status: params[1], to_status: params[2], reason: params[4] || params[3] });
        return { rows: [] };
      }
      if (s.startsWith("INSERT INTO hackwarts.registration_idempotency")) {
        db.idempotency.set(params[0], { client_token: params[0], request_fingerprint: params[1], team_id: params[2], reference_code: params[3] });
        return { rows: [] };
      }
      if (s.startsWith("INSERT INTO hackwarts.email_jobs")) {
        const id = `job-${db.emailJobs.length + 1}`;
        const hasTypeParam = params.length === 7;
        const jobType = hasTypeParam ? params[3] : "registration_confirmation";
        const recipientEmail = hasTypeParam ? params[4] : params[3];
        const recipientName = hasTypeParam ? params[5] : params[4];
        const rawPayload = params[params.length - 1];
        if (!db.emailJobs.some((j) => j.idempotency_key === params[0])) {
          db.emailJobs.push({
            id, idempotency_key: params[0], team_id: params[1], participant_id: params[2],
            job_type: jobType, recipient_email: recipientEmail, recipient_name: recipientName,
            payload: JSON.parse(rawPayload), status: "pending", attempts: 0, max_attempts: 5
          });
        }
        return { rows: [] };
      }
      if (s.includes("FROM hackwarts.admin_profiles")) {
        return { rows: params[0] === admin.id ? [admin] : [] };
      }
      if (s.startsWith("INSERT INTO hackwarts.admin_sessions")) {
        const rec = { session_id: "sess-1", admin_id: params[0], token_hash: params[1], expires_at: params[2], revoked_at: null };
        db.sessions.set(params[1], rec);
        return { rows: [{ id: rec.session_id, expires_at: rec.expires_at }] };
      }
      if (s.includes("FROM hackwarts.admin_sessions")) {
        const rec = db.sessions.get(params[0]);
        return { rows: rec ? [{ ...rec, email: admin.email, display_name: admin.display_name, role: admin.role, is_active: admin.is_active }] : [] };
      }
      if (s.startsWith("INSERT INTO hackwarts.audit_logs")) {
        db.auditLogs.push({ id: `aud-${db.auditLogs.length + 1}`, actor_admin_id: params[0], action: params[1], target_type: params[2], target_id: params[3], summary: JSON.parse(params[4]), created_at: new Date().toISOString() });
        return { rows: [] };
      }
      if (s.includes("FROM hackwarts.audit_logs l")) {
        return { rows: db.auditLogs };
      }
      if (s.includes("FROM hackwarts.teams t") && s.includes("FOR UPDATE OF t")) {
        const t = db.teams.find((x) => x.id === params[0]);
        return { rows: t ? [{ ...t, track_name: "Innovate" }] : [] };
      }
      if (s.startsWith("UPDATE hackwarts.teams SET status")) {
        const t = db.teams.find((x) => x.id === params[0]);
        if (t) t.status = params[1];
        return { rows: [] };
      }
      if (s.includes("FROM hackwarts.participants WHERE team_id = $1")) {
        return { rows: db.participants.filter((p) => p.team_id === params[0]) };
      }
      if (s.startsWith("INSERT INTO hackwarts.participant_passes")) {
        passCounter++;
        const p = { id: `pass-${passCounter}`, pass_code: params[0], team_id: params[1], participant_id: params[2], status: "active" };
        db.passes.push(p);
        return { rows: [{ id: p.id, pass_code: p.pass_code }] };
      }
      if (s.startsWith("SELECT participant_id, team_id FROM hackwarts.participant_passes")) {
        const p = db.passes.find((x) => x.id === params[0]);
        return { rows: p ? [p] : [] };
      }
      if (s.startsWith("WITH candidate AS")) {
        const due = [];
        for (const j of db.emailJobs) {
          if ((j.status === "pending" || j.status === "failed") && j.attempts < j.max_attempts) {
            j.status = "processing";
            j.attempts++;
            due.push(j);
          }
        }
        return { rows: due };
      }
      if (s.startsWith("UPDATE hackwarts.email_jobs") && s.includes("status = 'sent'")) {
        const j = db.emailJobs.find((x) => x.id === params[0]);
        if (j) { j.status = "sent"; j.provider = params[1]; j.provider_message_id = params[2]; }
        return { rows: [] };
      }
      return { rows: [] };
    }),
    release: vi.fn()
  };

  const pool = { connect: vi.fn(async () => client), query: client.query };
  const authProvider = {
    signInWithPassword: vi.fn(async () => ({ data: { user: { id: admin.id, email: admin.email } }, error: null }))
  };

  return { pool, authProvider, db };
}

describe("Phase 8 Unified Server Static Security & Full End-to-End Lifecycle", () => {
  it("serves explicitly allowlisted frontend & admin pages while blocking .env, backend source, .git, docs, and tests", async () => {
    const cfg = makeConfig();
    const { pool, authProvider } = createFullE2EMock();
    const app = createApp(cfg, { pool, authProvider });

    const okHome = await request(app).get("/");
    expect(okHome.status).toBe(200);
    expect(okHome.headers["content-type"]).toContain("text/html");

    const okAdmin = await request(app).get("/admin");
    expect(okAdmin.status).toBe(200);
    expect(okAdmin.headers["cache-control"]).toBe("no-store");
    expect(okAdmin.headers["x-robots-tag"]).toContain("noindex");

    const okJs = await request(app).get("/js/config.js");
    expect(okJs.status).toBe(200);

    const sensitivePaths = [
      "/.env",
      "/backend/.env",
      "/backend/.env.example",
      "/.git/HEAD",
      "/backend/src/server.js",
      "/backend/src/config/env.js",
      "/backend/src/database/migrations/001_initial_schema.sql",
      "/backend/tests/health.test.js",
      "/DEVELOPMENT_STATUS.md",
      "/MASTER_DEVELOPMENT_PROMPT.md",
      "/Hackwarts_Business_Rule_Decisions.md",
      "/package.json",
      "/backend/package.json",
      "/backend/node_modules/pg/package.json",
      "/css/../backend/.env"
    ];
    for (const p of sensitivePaths) {
      const blocked = await request(app).get(p);
      expect(blocked.status).toBe(404);
    }

    // Verify Admin Council button targets /admin only on homepage and fixed Super Admin role in admin.html
    const mainJs = fs.readFileSync(path.resolve("../js/main.js"), "utf8");
    expect(mainJs).toContain('page === "home" ? \'<a id="admin-council-link" class="fx-btn admin-council-btn" href="/admin">Admin Council</a>\'');
    expect(fs.readFileSync(path.resolve("../index.html"), "utf8")).toContain('data-page="home"');
    for (const nonHome of ["about.html", "event.html", "legends.html", "register.html", "privacy.html"]) {
      expect(fs.readFileSync(path.resolve("..", nonHome), "utf8")).not.toContain('data-page="home"');
    }

    const adminHtml = fs.readFileSync(path.resolve("../admin.html"), "utf8");
    expect(adminHtml).toContain('id="org-role" value="super_admin"');
    expect(adminHtml).not.toContain('<option value="coordinator">');
    expect(adminHtml).not.toContain('<option value="reviewer">');

    // Verify root /favicon.ico and all /assets/favicon/* assets return 200 with safe caching & mime types
    const rootIco = await request(app).get("/favicon.ico");
    expect(rootIco.status).toBe(200);
    expect(rootIco.headers["content-type"]).toContain("image/x-icon");
    expect(rootIco.headers["cache-control"]).toBe("public, max-age=86400");

    const pngFavicons = [
      "/assets/favicon/favicon-16x16.png",
      "/assets/favicon/favicon-32x32.png",
      "/assets/favicon/favicon-48x48.png",
      "/assets/favicon/favicon-192x192.png",
      "/assets/favicon/favicon-512x512.png",
      "/assets/favicon/apple-touch-icon.png"
    ];
    for (const favUrl of pngFavicons) {
      const favRes = await request(app).get(favUrl);
      expect(favRes.status).toBe(200);
      expect(favRes.headers["content-type"]).toContain("image/png");
      expect(favRes.headers["cache-control"]).toBe("public, max-age=604800");
    }

    const assetIco = await request(app).get("/assets/favicon/favicon.ico");
    expect(assetIco.status).toBe(200);
    expect(assetIco.headers["content-type"]).toContain("image/x-icon");

    // Verify traversal/hidden exposure remains blocked and every HTML page declares the versioned favicons
    expect((await request(app).get("/vercel.json")).status).toBe(404);
    expect((await request(app).get("/assets/favicon/../../backend/.env")).status).toBe(404);

    for (const htmlFile of ["index.html", "about.html", "event.html", "legends.html", "register.html", "privacy.html", "admin.html"]) {
      const htmlSrc = fs.readFileSync(path.resolve("..", htmlFile), "utf8");
      expect(htmlSrc).toContain('/favicon.ico?v=e5c4a1f1f5');
      expect(htmlSrc).toContain('/assets/favicon/favicon-32x32.png?v=e5c4a1f1f5');
      expect(htmlSrc).toContain('/assets/favicon/apple-touch-icon.png?v=e5c4a1f1f5');
    }
  });

  it("executes complete E2E workflow: Registration -> Email Job -> Login -> Shortlist -> Approve -> PDF Pass -> Worker Delivery -> Audit Logs", async () => {
    const cfg = makeConfig();
    const { pool, authProvider, db } = createFullE2EMock();
    const app = createApp(cfg, { pool, authProvider });
    const worker = createEmailWorker({
      getPool: () => pool,
      emailSender: createEmailSender(cfg),
      config: cfg
    });

    // 1. Public Registration
    const regRes = await request(app).post("/api/registrations").send({
      name: "Luna Lovegood",
      email: "luna@ipec.edu",
      college: "IPEC, Ghaziabad",
      course: "B.Tech CSE",
      year: "2nd Year",
      track: "Innovate",
      team: "Nargle Hunters",
      size: 3,
      m2n: "Neville Longbottom",
      m2e: "neville@ipec.edu",
      m3n: "Ginny Weasley",
      m3e: "ginny@ipec.edu",
      consent: true,
      clientToken: crypto.randomUUID()
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.reference).toMatch(/^HW27-[A-Z0-9]{8}$/);
    expect(db.emailJobs).toHaveLength(1);

    // 2. Email worker processes registration confirmation
    const cycle1 = await worker.runCycle();
    expect(cycle1.sent).toBe(1);
    expect(db.emailJobs[0].status).toBe("sent");

    // 3. Organizer login via Supabase Auth mock
    const loginRes = await request(app)
      .post("/api/admin/auth/login")
      .send({ email: "council@hacksphere.org", password: "CouncilStrongPassword!2027" });
    expect(loginRes.status).toBe(200);
    const cookieHeader = loginRes.headers["set-cookie"].map((c) => c.split(";")[0]).join("; ");
    const csrfToken = loginRes.body.csrfToken;

    // 4. Shortlist & Approve team (with CSRF + confirmation)
    const shortlistRes = await request(app)
      .post("/api/admin/teams/team-e2e-1/status")
      .set("Cookie", cookieHeader)
      .set("X-CSRF-Token", csrfToken)
      .send({ status: "shortlisted" });
    expect(shortlistRes.status).toBe(200);

    const approveRes = await request(app)
      .post("/api/admin/teams/team-e2e-1/status")
      .set("Cookie", cookieHeader)
      .set("X-CSRF-Token", csrfToken)
      .send({ status: "approved", confirmed: true, reason: "Verified full team roster" });
    expect(approveRes.status).toBe(200);
    expect(db.passes).toHaveLength(3);

    // 5. Generate & download PDF pass cleanly
    const pdfRes = await request(app)
      .get("/api/admin/passes/pass-1/pdf")
      .set("Cookie", cookieHeader);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers["content-type"]).toContain("application/pdf");
    expect(Buffer.from(pdfRes.body).subarray(0, 5).toString("utf8")).toBe("%PDF-");

    // 6. Email worker delivers shortlisting + approval + 3 PDF pass emails (5 new jobs)
    const cycle2 = await worker.runCycle();
    expect(cycle2.sent).toBe(5);
    expect(db.emailJobs.every((j) => j.status === "sent")).toBe(true);

    // 7. Verify complete audit trail
    const auditRes = await request(app)
      .get("/api/admin/audit-logs")
      .set("Cookie", cookieHeader);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.logs.map((l) => l.action)).toEqual([
      "admin.login",
      "team.status_changed",
      "team.status_changed"
    ]);
  });
});
