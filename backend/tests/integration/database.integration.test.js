import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { closeRuntimePool, getRuntimePool } from "../../src/database/pool.js";

const isEnabled = process.env.RUN_DB_INTEGRATION === "true";

describe.skipIf(!isEnabled)("Live PostgreSQL Integration Checks (non-destructive)", () => {
  it("verifies runtime readiness endpoint against configured database without writing participant records", async () => {
    expect(env.databaseUrl).toBeTruthy();
    const pool = getRuntimePool(env);
    try {
      const app = createApp(env, { pool });
      const res = await request(app).get("/api/ready");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        status: "ready",
        database: "connected"
      });
    } finally {
      await closeRuntimePool();
    }
  });
});
