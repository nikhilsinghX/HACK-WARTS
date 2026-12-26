import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { createErrorMiddleware } from "../src/middleware/error.middleware.js";
import { requestIdMiddleware } from "../src/middleware/requestId.middleware.js";

function buildTestConfig(overrides = {}) {
  return {
    nodeEnv: "test",
    isProduction: false,
    isTest: true,
    port: 5000,
    corsOrigins: ["http://localhost:5500", "http://127.0.0.1:5500"],
    logLevel: "silent",
    rateLimitWindowMs: 60000,
    rateLimitMax: 100,
    ...overrides
  };
}

describe("Environment configuration validation", () => {
  it("applies safe development defaults when optional env vars are omitted", () => {
    const parsed = parseEnv({ NODE_ENV: "development" });
    expect(parsed.port).toBe(5000);
    expect(parsed.corsOrigins).toEqual(["http://localhost:5500", "http://127.0.0.1:5500"]);
    expect(parsed.rateLimitWindowMs).toBe(900000);
    expect(parsed.rateLimitMax).toBe(100);
  });

  it("requires explicit CORS_ORIGINS in production", () => {
    expect(() => parseEnv({ NODE_ENV: "production" })).toThrow(/CORS_ORIGINS is required in production/i);
  });
});

describe("Hackwarts Backend Phase 1 Foundation", () => {
  const app = createApp(buildTestConfig());

  it("GET /api/health returns HTTP 200 with exact liveness schema and valid ISO-8601 timestamp", async () => {
    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      status: "healthy",
      service: "hackwarts-backend",
      version: "1.0.0",
      timestamp: expect.any(String)
    });

    const parsedDate = Date.parse(res.body.timestamp);
    expect(Number.isNaN(parsedDate)).toBe(false);
    expect(new Date(parsedDate).toISOString()).toBe(res.body.timestamp);
  });

  it("includes Helmet security headers and hides x-powered-by disclosure header", async () => {
    const res = await request(app).get("/api/health");

    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBeDefined();
  });

  it("generates unique X-Request-Id headers and preserves valid incoming X-Request-Id", async () => {
    const autoRes = await request(app).get("/api/health");
    expect(autoRes.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/i);

    const customId = "hw-trace-12345678";
    const echoRes = await request(app).get("/api/health").set("X-Request-Id", customId);
    expect(echoRes.headers["x-request-id"]).toBe(customId);
  });

  it("returns structured 404 JSON for unknown routes", async () => {
    const res = await request(app).get("/api/non-existent-route");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: "ROUTE_NOT_FOUND",
        message: "Route GET /api/non-existent-route was not found"
      },
      requestId: expect.any(String)
    });
    expect(res.body.requestId).toBe(res.headers["x-request-id"]);
  });

  it("allows configured CORS origins and blocks disallowed origins cleanly", async () => {
    const allowedRes = await request(app)
      .get("/api/health")
      .set("Origin", "http://localhost:5500");

    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers["access-control-allow-origin"]).toBe("http://localhost:5500");

    const blockedRes = await request(app)
      .get("/api/health")
      .set("Origin", "https://unauthorized.example.com");

    expect(blockedRes.status).toBe(403);
    expect(blockedRes.headers["access-control-allow-origin"]).toBeUndefined();
    expect(blockedRes.body.success).toBe(false);
    expect(blockedRes.body.error.code).toBe("CORS_NOT_ALLOWED");
    expect(blockedRes.body.requestId).toBe(blockedRes.headers["x-request-id"]);
  });

  it("returns structured 400 INVALID_JSON error on malformed JSON payloads", async () => {
    const res = await request(app)
      .post("/api/health")
      .set("Content-Type", "application/json")
      .send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: "INVALID_JSON",
        message: "Malformed JSON request body"
      },
      requestId: expect.any(String)
    });
  });

  it("enforces configurable API rate limits in isolation", async () => {
    const limitedApp = createApp(buildTestConfig({ rateLimitMax: 2, rateLimitWindowMs: 60000 }));

    const r1 = await request(limitedApp).get("/api/unknown");
    const r2 = await request(limitedApp).get("/api/unknown");
    const r3 = await request(limitedApp).get("/api/unknown");

    expect(r1.status).toBe(404);
    expect(r2.status).toBe(404);
    expect(r3.status).toBe(429);
    await request(limitedApp).get("/api/health").expect(200);
    await request(limitedApp).head("/api/health/").expect(200);
    await request(limitedApp).get("/api/ready").expect(429);
    await request(limitedApp).post("/api/health").expect(429);
    expect(r3.body).toEqual({
      success: false,
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests, please try again later"
      },
      requestId: expect.any(String)
    });
  });

  it("sanitizes unexpected 500 errors in production without exposing stack traces", async () => {
    const errApp = express();
    errApp.use(requestIdMiddleware);
    errApp.get("/boom", () => {
      throw new Error("Internal database connection string leaked here");
    });
    errApp.use(createErrorMiddleware(true));

    const res = await request(errApp).get("/boom");
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(res.body.error.message).toBe("An unexpected server error occurred");
    expect(JSON.stringify(res.body)).not.toContain("Internal database connection");
    expect(JSON.stringify(res.body)).not.toContain("stack");
  });
});
