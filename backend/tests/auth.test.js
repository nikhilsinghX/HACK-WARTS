import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { getPermissionsForRole, hasPermission, ORGANIZER_ROLES, PERMISSIONS } from "../src/config/permissions.js";

function makeConfig(overrides = {}) {
  return parseEnv({
    NODE_ENV: "test",
    CORS_ORIGINS: "http://localhost:5000",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgresql://hackwarts_app:pass@pooler.example.com:5432/postgres",
    ADMIN_SESSION_SECRET: "test-session-secret-minimum-32-chars-long!",
    ...overrides
  });
}

function createAuthMockEnv({
  admins = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      email: "lead@hackwarts.dev",
      display_name: "Lead Super Admin",
      role: "super_admin",
      is_active: true,
      created_at: "2026-12-15T00:00:00Z"
    }
  ],
  signInOk = true,
  userIdOverride = null
} = {}) {
  const sessions = new Map();
  const auditLogs = [];

  const pool = {
    connect: vi.fn(async () => ({ query: pool.query, release: vi.fn() })),
    query: vi.fn(async (sql, params = []) => {
      const s = sql.trim();
      if (s.includes("FROM hackwarts.admin_profiles")) {
        const match = admins.find(
          (a) =>
            params[0] === a.id ||
            String(params[0]).toLowerCase() === a.email.toLowerCase()
        );
        return { rows: match ? [match] : [] };
      }
      if (s.startsWith("INSERT INTO hackwarts.admin_sessions")) {
        const sess = {
          session_id: `sess-${sessions.size + 1}`,
          admin_id: params[0],
          token_hash: params[1],
          expires_at: params[2],
          revoked_at: null
        };
        sessions.set(params[1], sess);
        return { rows: [{ id: sess.session_id, expires_at: sess.expires_at }] };
      }
      if (s.includes("FROM hackwarts.admin_sessions")) {
        const sess = sessions.get(params[0]);
        if (!sess) return { rows: [] };
        const owner = admins.find((a) => a.id === sess.admin_id);
        if (!owner) return { rows: [] };
        return {
          rows: [
            {
              session_id: sess.session_id,
              expires_at: sess.expires_at,
              revoked_at: sess.revoked_at,
              admin_id: owner.id,
              email: owner.email,
              display_name: owner.display_name,
              role: owner.role,
              is_active: owner.is_active
            }
          ]
        };
      }
      if (s.startsWith("UPDATE hackwarts.admin_sessions")) {
        const sess = sessions.get(params[0]);
        if (!sess || sess.revoked_at) return { rows: [] };
        sess.revoked_at = new Date().toISOString();
        return { rows: [{ id: sess.session_id, admin_id: sess.admin_id }] };
      }
      if (s.startsWith("INSERT INTO hackwarts.audit_logs")) {
        auditLogs.push({ actorAdminId: params[0], action: params[1], targetType: params[2], targetId: params[3] });
        return { rows: [] };
      }
      return { rows: [] };
    })
  };

  const authProvider = {
    signInWithPassword: vi.fn(async ({ email }) => {
      if (!signInOk) return { data: { user: null }, error: { message: "Invalid login credentials" } };
      const matched = admins.find((a) => a.email.toLowerCase() === String(email).toLowerCase());
      return {
        data: { user: { id: userIdOverride || matched?.id || "99999999-9999-4999-8999-999999999999", email } },
        error: null
      };
    }),
    getUser: vi.fn(async (token) => {
      if (token === "valid-supabase-jwt" && admins[0]) {
        return { data: { user: { id: admins[0].id, email: admins[0].email } }, error: null };
      }
      return { data: { user: null }, error: { message: "Invalid token" } };
    })
  };

  return { pool, authProvider, sessions, auditLogs };
}

describe("Phase 4 Single-Role RBAC Permission Matrix (super_admin only)", () => {
  it("grants full permissions to super_admin and denies removed coordinator, reviewer, and unsupported roles", () => {
    expect(ORGANIZER_ROLES).toEqual(["super_admin"]);
    for (const perm of Object.values(PERMISSIONS)) {
      expect(hasPermission("super_admin", perm)).toBe(true);
      expect(hasPermission("coordinator", perm)).toBe(false);
      expect(hasPermission("reviewer", perm)).toBe(false);
      expect(hasPermission("admin", perm)).toBe(false);
    }
    expect(getPermissionsForRole("coordinator")).toEqual([]);
    expect(getPermissionsForRole("reviewer")).toEqual([]);
    expect(getPermissionsForRole("super_admin")).toEqual(Object.values(PERMISSIONS));
  });

  it("requires ADMIN_SESSION_SECRET >= 32 characters in production", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        CORS_ORIGINS: "https://hackwarts.example.com",
        ADMIN_SESSION_SECRET: "short"
      })
    ).toThrow(/ADMIN_SESSION_SECRET/);
  });
});

describe("Phase 4 Organizer Auth, Multi-Admin Sessions, CSRF & Brute-Force Protection", () => {
  it("logs in via Supabase Auth as super_admin, supports independent multi-admin sessions, enforces CSRF, and attributes audit logs", async () => {
    const admin1 = {
      id: "11111111-1111-4111-8111-111111111111",
      email: "lead@hackwarts.dev",
      display_name: "Lead Super Admin",
      role: "super_admin",
      is_active: true,
      created_at: "2026-12-15T00:00:00Z"
    };
    const admin2 = {
      id: "22222222-2222-4222-8222-222222222222",
      email: "cohead@hackwarts.dev",
      display_name: "Second Super Admin",
      role: "super_admin",
      is_active: true,
      created_at: "2026-12-16T00:00:00Z"
    };
    const envMock = createAuthMockEnv({ admins: [admin1, admin2] });
    const app = createApp(makeConfig(), { pool: envMock.pool, authProvider: envMock.authProvider });

    const loginRes = await request(app)
      .post("/api/admin/auth/login")
      .send({ email: "lead@hackwarts.dev", password: "CorrectHorseBattery!1" });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.success).toBe(true);
    expect(loginRes.body.admin.role).toBe("super_admin");
    expect(loginRes.body.csrfToken).toBeTruthy();

    const cookies1 = loginRes.headers["set-cookie"];
    expect(cookies1.some((c) => c.startsWith("hw_admin_session=") && c.includes("HttpOnly"))).toBe(true);
    expect(cookies1.some((c) => c.startsWith("hw_csrf="))).toBe(true);
    const cookieHeader1 = cookies1.map((c) => c.split(";")[0]).join("; ");

    // Second Super Admin logs in with independent session
    const loginRes2 = await request(app)
      .post("/api/admin/auth/login")
      .send({ email: "cohead@hackwarts.dev", password: "CorrectHorseBattery!2" });
    expect(loginRes2.status).toBe(200);
    expect(loginRes2.body.admin.id).toBe(admin2.id);
    const cookieHeader2 = loginRes2.headers["set-cookie"].map((c) => c.split(";")[0]).join("; ");

    // Both independent sessions resolve to their respective accounts
    const meRes1 = await request(app).get("/api/admin/auth/me").set("Cookie", cookieHeader1);
    const meRes2 = await request(app).get("/api/admin/auth/me").set("Cookie", cookieHeader2);
    expect(meRes1.status).toBe(200);
    expect(meRes1.body.admin.email).toBe("lead@hackwarts.dev");
    expect(meRes2.status).toBe(200);
    expect(meRes2.body.admin.email).toBe("cohead@hackwarts.dev");

    // Mutating logout without CSRF token is rejected (403)
    const csrfFail = await request(app).post("/api/admin/auth/logout").set("Cookie", cookieHeader1);
    expect(csrfFail.status).toBe(403);
    expect(csrfFail.body.error.code).toBe("CSRF_VALIDATION_FAILED");

    // Logout admin1 revokes ONLY admin1 session; admin2 remains authenticated
    const logoutOk = await request(app)
      .post("/api/admin/auth/logout")
      .set("Cookie", cookieHeader1)
      .set("X-CSRF-Token", loginRes.body.csrfToken);
    expect(logoutOk.status).toBe(200);

    const replayRes = await request(app).get("/api/admin/auth/me").set("Cookie", cookieHeader1);
    expect(replayRes.status).toBe(401);

    const me2StillAlive = await request(app).get("/api/admin/auth/me").set("Cookie", cookieHeader2);
    expect(me2StillAlive.status).toBe(200);
    expect(me2StillAlive.body.admin.id).toBe(admin2.id);

    expect(envMock.auditLogs).toEqual([
      expect.objectContaining({ actorAdminId: admin1.id, action: "admin.login" }),
      expect.objectContaining({ actorAdminId: admin2.id, action: "admin.login" }),
      expect.objectContaining({ actorAdminId: admin1.id, action: "admin.logout" })
    ]);
  });

  it("rejects tampered cookies, expired sessions, legacy coordinator/reviewer accounts, non-provisioned users, and enforces login rate limits", async () => {
    const envMock = createAuthMockEnv();
    const app = createApp(makeConfig(), {
      pool: envMock.pool,
      authProvider: envMock.authProvider,
      loginLimitMax: 2
    });

    // Tampered cookie
    const badCookie = await request(app)
      .get("/api/admin/auth/me")
      .set("Cookie", "hw_admin_session=forged.invalidsignature");
    expect(badCookie.status).toBe(401);

    // Valid Supabase Bearer JWT mode
    const bearerOk = await request(app)
      .get("/api/admin/auth/me")
      .set("Authorization", "Bearer valid-supabase-jwt");
    expect(bearerOk.status).toBe(200);

    // Legacy non-super_admin account rejected without auto-promotion
    const legacyMock = createAuthMockEnv({
      admins: [{
        id: "33333333-3333-4333-8333-333333333333",
        email: "legacy@hackwarts.dev",
        display_name: "Legacy Role",
        role: "coordinator",
        is_active: true
      }]
    });
    const appLegacy = createApp(makeConfig(), { pool: legacyMock.pool, authProvider: legacyMock.authProvider });
    const legacyDeny = await request(appLegacy)
      .post("/api/admin/auth/login")
      .send({ email: "legacy@hackwarts.dev", password: "ValidPassword123!" });
    expect(legacyDeny.status).toBe(403);
    expect(legacyDeny.body.error.code).toBe("FORBIDDEN");

    // Expired session detection
    await request(app)
      .post("/api/admin/auth/login")
      .send({ email: "lead@hackwarts.dev", password: "ValidPassword123!" });
    const login2 = await request(app)
      .post("/api/admin/auth/login")
      .send({ email: "lead@hackwarts.dev", password: "ValidPassword123!" });
    for (const sess of envMock.sessions.values()) {
      sess.expires_at = new Date(Date.now() - 60_000).toISOString();
    }
    const cookieHeader = login2.headers["set-cookie"].map((c) => c.split(";")[0]).join("; ");
    const expRes = await request(app).get("/api/admin/auth/me").set("Cookie", cookieHeader);
    expect(expRes.status).toBe(401);
    expect(expRes.body.error.code).toBe("SESSION_EXPIRED");

    // 3rd login attempt hits login brute-force limiter
    const rateRes = await request(app)
      .post("/api/admin/auth/login")
      .send({ email: "lead@hackwarts.dev", password: "ValidPassword123!" });
    expect(rateRes.status).toBe(429);
    expect(rateRes.body.error.code).toBe("AUTH_RATE_LIMIT_EXCEEDED");

    // Non-provisioned user blocked (no public organizer signup)
    const noProfileMock = createAuthMockEnv({ admins: [] });
    const appNoProfile = createApp(makeConfig(), {
      pool: noProfileMock.pool,
      authProvider: noProfileMock.authProvider
    });
    const denyRes = await request(appNoProfile)
      .post("/api/admin/auth/login")
      .send({ email: "stranger@example.com", password: "ValidPassword123!" });
    expect(denyRes.status).toBe(403);
    expect(denyRes.body.error.code).toBe("FORBIDDEN");
  });

  it("handles invalid credentials, failed logout, post-logout API denial, no-store headers, and stale identity DOM guards", async () => {
    // 1. Invalid password login -> 401 INVALID_CREDENTIALS
    const badCredMock = createAuthMockEnv({ signInOk: false });
    const appBad = createApp(makeConfig(), { pool: badCredMock.pool, authProvider: badCredMock.authProvider });
    const badLogin = await request(appBad)
      .post("/api/admin/auth/login")
      .send({ email: "lead@hackwarts.dev", password: "WrongPassword123!" });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(badLogin.headers["cache-control"]).toContain("no-store");

    // 2. Disabled organizer account -> 403 FORBIDDEN
    const disabledMock = createAuthMockEnv({
      admins: [{
        id: "11111111-1111-4111-8111-111111111111",
        email: "disabled@hackwarts.dev",
        display_name: "Disabled Admin",
        role: "super_admin",
        is_active: false
      }]
    });
    const appDisabled = createApp(makeConfig(), { pool: disabledMock.pool, authProvider: disabledMock.authProvider });
    const disabledRes = await request(appDisabled)
      .post("/api/admin/auth/login")
      .send({ email: "disabled@hackwarts.dev", password: "ValidPassword123!" });
    expect(disabledRes.status).toBe(403);

    // 3. Independent sessions + failed DB logout + post-logout protected route rejection
    const admin1 = {
      id: "11111111-1111-4111-8111-111111111111",
      email: "lead@hackwarts.dev",
      display_name: "Lead Super Admin",
      role: "super_admin",
      is_active: true
    };
    const admin2 = {
      id: "22222222-2222-4222-8222-222222222222",
      email: "peer@hackwarts.dev",
      display_name: "Peer Super Admin",
      role: "super_admin",
      is_active: true
    };
    const dualMock = createAuthMockEnv({ admins: [admin1, admin2] });
    const appDual = createApp(makeConfig(), { pool: dualMock.pool, authProvider: dualMock.authProvider });

    const l1 = await request(appDual).post("/api/admin/auth/login").send({ email: admin1.email, password: "Password!1" });
    const l2 = await request(appDual).post("/api/admin/auth/login").send({ email: admin2.email, password: "Password!2" });
    const c1 = l1.headers["set-cookie"].map((c) => c.split(";")[0]).join("; ");
    const c2 = l2.headers["set-cookie"].map((c) => c.split(";")[0]).join("; ");

    // Simulate transient DB failure during logout -> returns 500 without falsely reporting 200 or revoking session
    const origQuery = dualMock.pool.query;
    dualMock.pool.query = vi.fn(async (sql, params) => {
      if (String(sql).trim().startsWith("UPDATE hackwarts.admin_sessions")) {
        throw new Error("Transient DB failure");
      }
      return origQuery(sql, params);
    });
    const failedLogout = await request(appDual)
      .post("/api/admin/auth/logout")
      .set("Cookie", c1)
      .set("X-CSRF-Token", l1.body.csrfToken);
    expect(failedLogout.status).toBe(500);

    // Restore DB and perform successful logout for admin1
    dualMock.pool.query = origQuery;
    const okLogout = await request(appDual)
      .post("/api/admin/auth/logout")
      .set("Cookie", c1)
      .set("X-CSRF-Token", l1.body.csrfToken);
    expect(okLogout.status).toBe(200);
    expect(okLogout.headers["cache-control"]).toContain("no-store");
    const clearedCookies = okLogout.headers["set-cookie"];
    expect(clearedCookies.every((c) => c.includes("Max-Age=0") && c.includes("Expires=Thu, 01 Jan 1970 00:00:00 GMT"))).toBe(true);

    // Subsequent protected routes & logout for admin1 MUST reject 401 while admin2 stays authenticated!
    const statsAfterLogout = await request(appDual).get("/api/admin/stats").set("Cookie", c1);
    expect(statsAfterLogout.status).toBe(401);
    expect(statsAfterLogout.headers["cache-control"]).toContain("no-store");

    const meAfterLogout = await request(appDual).get("/api/admin/auth/me").set("Cookie", c1);
    expect(meAfterLogout.status).toBe(401);

    const peerStats = await request(appDual).get("/api/admin/stats").set("Cookie", c2);
    expect(peerStats.status).toBe(200);
    expect(peerStats.headers["cache-control"]).toContain("no-store");

    // 4. Static /admin headers & frontend stale-identity / bfcache protection checks
    const adminPageRes = await request(appDual).get("/admin");
    expect(adminPageRes.status).toBe(200);
    expect(adminPageRes.headers["cache-control"]).toBe("no-store");
    expect(adminPageRes.headers["pragma"]).toBe("no-cache");
    expect(adminPageRes.headers["expires"]).toBe("0");

    const adminCss = fs.readFileSync(path.resolve("../css/admin.css"), "utf8");
    expect(adminCss).toContain("[hidden] { display: none !important; }");

    const adminJs = fs.readFileSync(path.resolve("../js/admin.js"), "utf8");
    expect(adminJs).toContain("clearSensitiveDom()");
    expect(adminJs).toContain("clearSessionAndShowLogin");
    expect(adminJs).toContain("pageshow");
    expect(adminJs).toContain("isStale");
  });
});
