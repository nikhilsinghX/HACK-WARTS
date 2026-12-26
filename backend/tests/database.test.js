import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { buildPoolConfig, buildSslConfig } from "../src/config/database.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseReadiness, REQUIRED_MIGRATIONS } from "../src/database/pool.js";
import { getMigrationStatus, listMigrationFiles, runPendingMigrations } from "../src/database/migrator.js";
import { buildAlterRoleStatement, configureAppRole, validateRolePassword } from "../src/scripts/setup-app-role.js";

function buildTestConfig(overrides = {}) {
  return parseEnv({
    NODE_ENV: "test",
    CORS_ORIGINS: "http://localhost:5500",
    LOG_LEVEL: "silent",
    ...overrides
  });
}

describe("Database environment & TLS configuration", () => {
  it("supports isolated tests without database credentials and keeps migration/runtime URLs separate", () => {
    const cfg = buildTestConfig({
      DATABASE_MIGRATION_URL: "postgresql://postgres:secret@localhost:5432/postgres"
    });
    expect(cfg.databaseUrl).toBeNull();
    expect(cfg.databaseMigrationUrl).toContain("postgres");
    expect(cfg.databaseSsl).toBe(true);
    expect(cfg.databasePoolMax).toBe(5);
    expect(() => buildPoolConfig(cfg, { role: "runtime" })).toThrow(/DATABASE_URL is not configured/);
  });

  it("refuses disabling TLS in production and does not expose raw connection URIs in parse errors", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        CORS_ORIGINS: "https://hackwarts.example.com",
        DATABASE_SSL: "false"
      })
    ).toThrow(/DATABASE_SSL must remain enabled in production/);

    expect(() =>
      parseEnv({
        NODE_ENV: "development",
        DATABASE_URL: "http://user:supersecret@evil-host:5432/db"
      })
    ).toThrow(/postgres:.*postgresql:/);

    try {
      parseEnv({ NODE_ENV: "development", DATABASE_URL: "http://user:supersecret@evil-host:5432/db" });
    } catch (err) {
      expect(err.message).not.toContain("supersecret");
    }
  });

  it("enforces strict TLS verification (rejectUnauthorized: true) and loads PEM CA file when specified", () => {
    const cfgDefault = buildTestConfig({ DATABASE_SSL: "true" });
    expect(buildSslConfig(cfgDefault)).toEqual({ rejectUnauthorized: true });

    const mockFs = {
      readFileSync: vi.fn(() => "-----BEGIN CERTIFICATE-----\nFAKECERT\n-----END CERTIFICATE-----\n")
    };
    const cfgCa = buildTestConfig({ DATABASE_SSL: "true", DATABASE_SSL_CA_PATH: "./certs/prod-ca.crt" });
    const ssl = buildSslConfig(cfgCa, mockFs);
    expect(ssl.rejectUnauthorized).toBe(true);
    expect(ssl.ca).toContain("BEGIN CERTIFICATE");

    const badFs = { readFileSync: vi.fn(() => { throw new Error("ENOENT"); }) };
    expect(() => buildSslConfig(cfgCa, badFs)).toThrow(/Unable to read PostgreSQL CA certificate file/);
  });

  it("builds bounded pool settings suitable for Supabase session pooler", () => {
    const cfg = buildTestConfig({
      DATABASE_URL: "postgresql://hackwarts_app:pass@pooler.example.com:5432/postgres",
      DATABASE_POOL_MAX: "4",
      DATABASE_CONNECTION_TIMEOUT_MS: "4000",
      DATABASE_IDLE_TIMEOUT_MS: "20000",
      DATABASE_QUERY_TIMEOUT_MS: "8000"
    });
    const poolCfg = buildPoolConfig(cfg, { role: "runtime" });
    expect(poolCfg.max).toBe(4);
    expect(poolCfg.connectionTimeoutMillis).toBe(4000);
    expect(poolCfg.idleTimeoutMillis).toBe(20000);
    expect(poolCfg.query_timeout).toBe(8000);
    expect(poolCfg.ssl).toEqual({ rejectUnauthorized: true });
  });
});

describe("Database readiness logic & /api/ready endpoint", () => {
  it("returns HTTP 200 on GET /api/ready when database and migrations are verified using parameterized SQL", async () => {
    const release = vi.fn();
    const query = vi.fn(async (sql, params) => {
      if (sql.includes("SELECT 1")) return { rows: [{ ok: 1 }] };
      if (sql.includes("ANY($1::text[])")) {
        expect(params).toEqual([REQUIRED_MIGRATIONS]);
        return { rows: REQUIRED_MIGRATIONS.map((version) => ({ version })) };
      }
      throw new Error("Unexpected query");
    });
    const mockPool = { connect: vi.fn(async () => ({ query, release })) };
    const cfg = buildTestConfig({
      DATABASE_URL: "postgresql://hackwarts_app:pass@pooler.example.com:5432/postgres"
    });

    const app = createApp(cfg, { pool: mockPool });
    const res = await request(app).get("/api/ready");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      status: "ready",
      database: "connected"
    });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("returns safe HTTP 503 when DATABASE_URL is missing", async () => {
    const cfg = buildTestConfig({
      DATABASE_MIGRATION_URL: "postgresql://postgres:secret@pooler.example.com:5432/postgres"
    });
    const app = createApp(cfg);
    const res = await request(app).get("/api/ready");

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(res.body.error.message).toBe("Database service is not ready");
    expect(JSON.stringify(res.body)).not.toContain("pooler.example.com");
    expect(JSON.stringify(res.body)).not.toContain("postgres:");
  });

  it("returns safe HTTP 503 and releases client when readiness query or connection fails", async () => {
    const release = vi.fn();
    const failingPool = {
      connect: vi.fn(async () => ({
        query: vi.fn(async () => {
          throw new Error("password authentication failed for user postgres://leak:secret@host/db");
        }),
        release
      }))
    };
    const cfg = buildTestConfig({
      DATABASE_URL: "postgresql://hackwarts_app:pass@pooler.example.com:5432/postgres"
    });

    const app = createApp(cfg, { pool: failingPool });
    const res = await request(app).get("/api/ready");

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(JSON.stringify(res.body)).not.toContain("leak:secret");
    expect(JSON.stringify(res.body)).not.toContain("password authentication");
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("returns HTTP 503 when required migrations have not yet been applied", async () => {
    const release = vi.fn();
    const partialPool = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql) => {
          if (sql.includes("SELECT 1")) return { rows: [{ ok: 1 }] };
          return { rows: [{ version: "001_initial_schema" }] };
        }),
        release
      }))
    };
    const cfg = buildTestConfig({
      DATABASE_URL: "postgresql://hackwarts_app:pass@pooler.example.com:5432/postgres"
    });

    const readiness = await checkDatabaseReadiness(cfg, { pool: partialPool });
    expect(readiness.ready).toBe(false);
    expect(readiness.reason).toBe("migrations_pending");
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe("SQL migrations, tracking, roles, constraints, and RLS definitions", () => {
  it("discovers ordered migrations and applies pending migrations transactionally with advisory locking", async () => {
    const files = await listMigrationFiles();
    expect(files.map((f) => f.version)).toEqual(REQUIRED_MIGRATIONS);

    const calls = [];
    const appliedSet = new Map();
    const mockClient = {
      query: vi.fn(async (sql, params = []) => {
        calls.push({ sql, params });
        if (sql.includes("to_regclass")) {
          return { rows: [{ table_name: appliedSet.size > 0 ? "hackwarts.schema_migrations" : null }] };
        }
        if (sql.startsWith("SELECT version, checksum") && sql.includes("FROM hackwarts.schema_migrations")) {
          return {
            rows: [...appliedSet.entries()].map(([version, checksum]) => ({
              version,
              checksum,
              applied_at: new Date().toISOString()
            }))
          };
        }
        if (sql.startsWith("INSERT INTO hackwarts.schema_migrations")) {
          appliedSet.set(params[0], params[1]);
        }
        return { rows: [] };
      })
    };

    const firstRun = await runPendingMigrations(mockClient);
    expect(firstRun.applied).toEqual(REQUIRED_MIGRATIONS);
    expect(firstRun.skipped).toEqual([]);
    expect(calls.some((c) => c.sql.includes("pg_advisory_lock"))).toBe(true);
    expect(calls.some((c) => c.sql.includes("pg_advisory_unlock"))).toBe(true);

    const secondRun = await runPendingMigrations(mockClient);
    expect(secondRun.applied).toEqual([]);
    expect(secondRun.skipped).toEqual(REQUIRED_MIGRATIONS);

    const status = await getMigrationStatus(mockClient);
    expect(status.every((s) => s.status === "applied" && s.checksumMatch === true)).toBe(true);
  });

  it("enforces schema constraints, restricted non-superuser role, and RLS deny-by-default policies in SQL", () => {
    const m1 = fs.readFileSync(
      path.resolve("src/database/migrations/001_initial_schema.sql"),
      "utf8"
    );
    const m3 = fs.readFileSync(
      path.resolve("src/database/migrations/003_roles_and_rls.sql"),
      "utf8"
    );

    expect(m1).toContain("CREATE SCHEMA IF NOT EXISTS hackwarts");
    expect(m1).toContain("UUID PRIMARY KEY DEFAULT gen_random_uuid()");
    expect(m1).toContain("REFERENCES hackwarts.teams(id) ON DELETE CASCADE");
    expect(m1).toContain("CHECK (team_size BETWEEN 3 AND 5)");
    expect(m1).toContain("chk_leader_required_fields");
    expect(m1).toContain("uq_participants_one_leader_per_team");

    expect(m3).toContain("NOSUPERUSER");
    expect(m3).toContain("NOCREATEDB");
    expect(m3).toContain("NOCREATEROLE");
    expect(m3).toContain("NOBYPASSRLS");
    expect(m3).not.toMatch(/IDENTIFIED BY|WITH PASSWORD\s+'[^<]/i);
    expect(m3).toContain("ALTER TABLE hackwarts.teams ENABLE ROW LEVEL SECURITY");
    expect(m3).toContain("ALTER TABLE hackwarts.participants ENABLE ROW LEVEL SECURITY");
    expect(m3).toContain("GRANT SELECT ON TABLE hackwarts.schema_migrations TO hackwarts_app");
  });
});

describe("Interactive hackwarts_app role setup helper", () => {
  it("validates password length, confirmation matching, and safely escapes PostgreSQL literals", () => {
    expect(() => validateRolePassword("short", "short")).toThrow(/at least 16/);
    expect(() => validateRolePassword("ValidLongPassword!123", "DifferentLongPass!123")).toThrow(/do not match/);
    expect(() => validateRolePassword("ValidLong\0Password!123", "ValidLong\0Password!123")).toThrow(/NUL/);

    const tricky = "Abcd'1234\\efgh!@#$56";
    const sql = buildAlterRoleStatement(tricky);
    expect(sql.startsWith("ALTER ROLE hackwarts_app WITH LOGIN PASSWORD ")).toBe(true);
    expect(sql).toContain("''");
    expect(sql).toContain("\\\\");
    expect(sql).not.toMatch(/SUPERUSER|BYPASSRLS|CREATEDB|CREATEROLE|GRANT/i);
  });

  it("enables LOGIN for existing hackwarts_app without leaking passwords or altering permissions", async () => {
    const executed = [];
    const release = vi.fn();
    const end = vi.fn(async () => {});
    const mockClient = {
      query: vi.fn(async (sql, params) => {
        executed.push({ sql, params });
        if (sql.includes("FROM pg_roles")) return { rows: [{ "?column?": 1 }] };
        return { rows: [] };
      }),
      release
    };
    const mockPoolFactory = vi.fn(() => ({
      connect: vi.fn(async () => mockClient),
      end
    }));

    const outChunks = [];
    const stdout = { write: (txt) => outChunks.push(txt) };
    const secretPass = "SuperStrong'Hackwarts\\2027!";
    const promptFn = vi.fn(async () => secretPass);

    await configureAppRole({
      envConfig: buildTestConfig({
        DATABASE_MIGRATION_URL: "postgresql://postgres:secret@pooler.example.com:5432/postgres"
      }),
      poolFactory: mockPoolFactory,
      promptFn,
      stdout
    });

    expect(promptFn).toHaveBeenCalledTimes(2);
    expect(executed[0].params).toEqual(["hackwarts_app"]);
    expect(executed[1].sql).toMatch(/^ALTER ROLE hackwarts_app WITH LOGIN PASSWORD /);
    expect(outChunks.join("")).not.toContain(secretPass);
    expect(release).toHaveBeenCalledTimes(1);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("rejects clearly if hackwarts_app has not yet been created by migrations and always closes pool", async () => {
    const release = vi.fn();
    const end = vi.fn(async () => {});
    const mockPoolFactory = vi.fn(() => ({
      connect: vi.fn(async () => ({
        query: vi.fn(async () => ({ rows: [] })),
        release
      })),
      end
    }));

    await expect(
      configureAppRole({
        envConfig: buildTestConfig({
          DATABASE_MIGRATION_URL: "postgresql://postgres:secret@pooler.example.com:5432/postgres"
        }),
        poolFactory: mockPoolFactory,
        promptFn: async () => "ValidRolePassword#123456"
      })
    ).rejects.toThrow(/Run 'npm run db:migrate' first/);

    expect(release).toHaveBeenCalledTimes(1);
    expect(end).toHaveBeenCalledTimes(1);
  });
});

describe("Hardened Migrations 004 & 005 SQL Security & Integrity Invariants", () => {
  it("enforces participant/team integrity, pass ownership, append-only history/audit logs, and least-privilege RLS without FOR ALL", () => {
    const m4 = fs.readFileSync(
      path.resolve("src/database/migrations/004_registration_engine.sql"),
      "utf8"
    );
    const m5 = fs.readFileSync(
      path.resolve("src/database/migrations/005_organizer_and_delivery.sql"),
      "utf8"
    );

    // 004 integrity triggers & FK protections
    expect(m4).toContain("BEFORE INSERT OR UPDATE ON hackwarts.participants");
    expect(m4).toContain("SET search_path = hackwarts, pg_catalog");
    expect(m4).toContain("CONSTRAINT uq_participants_id_team UNIQUE (id, team_id)");
    expect(m4).toContain("fk_participant_passes_participant_team");
    expect(m4).toContain("enforce_pass_invariants");
    expect(m4).toContain("invalidate_passes_on_team_termination");
    expect(m4).toContain("prevent_append_only_mutation");
    expect(m4).toContain("trg_status_history_immutable");
    expect(m4).toContain("trg_audit_logs_immutable");
    expect(m4).toContain("enforce_team_status_transition");
    expect(m4).toContain("trg_teams_enforce_status_transition");
    expect(m4).not.toContain("override_admin_id");
    expect(m4).not.toMatch(/current_setting\s*\(/i);
    expect(m4).toContain("REVOKE CREATE ON SCHEMA hackwarts FROM hackwarts_app");

    // Zero FOR ALL or permissive WITH CHECK (true) in 004 & 005
    expect(m4).not.toMatch(/FOR\s+ALL/i);
    expect(m5).not.toMatch(/FOR\s+ALL/i);
    expect(m4).not.toMatch(/USING\s*\(\s*true\s*\)\s+WITH\s+CHECK\s*\(\s*true\s*\)/i);
    expect(m5).not.toMatch(/USING\s*\(\s*true\s*\)\s+WITH\s+CHECK\s*\(\s*true\s*\)/i);

    // Explicit table-level revoke before column-scoped UPDATE grants and strict append-only audit_logs in 005
    expect(m5).toContain("REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA hackwarts FROM hackwarts_app");
    expect(m5).toContain("GRANT SELECT, INSERT, UPDATE (status, invalidated_at, invalidation_reason, updated_at)");
    expect(m5).toContain("ON TABLE hackwarts.participant_passes TO hackwarts_app");
    expect(m5).toContain("GRANT SELECT, INSERT ON TABLE hackwarts.audit_logs TO hackwarts_app");
    expect(m4).not.toMatch(/GRANT\s+DELETE|GRANT\s+TRUNCATE/i);
    expect(m5).not.toMatch(/GRANT\s+DELETE|GRANT\s+TRUNCATE/i);
  });

  it("enforces single super_admin role, last-active-admin trigger, and safe pre-check in forward migration 006", () => {
    const m6 = fs.readFileSync(
      path.resolve("src/database/migrations/006_single_super_admin_role.sql"),
      "utf8"
    );
    expect(REQUIRED_MIGRATIONS).toContain("006_single_super_admin_role");
    expect(m6).toContain("WHERE role <> 'super_admin'");
    expect(m6).toContain("ALTER COLUMN role SET DEFAULT 'super_admin'");
    expect(m6).toContain("ADD CONSTRAINT chk_admin_profiles_single_role CHECK (role = 'super_admin')");
    expect(m6).toContain("WITH CHECK (role = 'super_admin')");
    expect(m6).toContain("prevent_last_super_admin_deactivation");
    expect(m6).toContain("trg_admin_profiles_protect_last_active");
  });
});
