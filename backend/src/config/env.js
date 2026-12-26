import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __envDir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__envDir, "../../.env"), quiet: true });

const DEV_DEFAULT_CORS = "http://localhost:5500,http://127.0.0.1:5500";
const EPHEMERAL_DEV_SESSION_SECRET = crypto.randomBytes(32).toString("hex");

function validateOptionalUrl(label, rawValue, allowedProtocols) {
  const trimmed = typeof rawValue === "string" ? rawValue.trim() : "";
  if (!trimmed) return null;

  let parsedUrl;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error(`Invalid environment configuration: ${label} must be a valid URL`);
  }

  if (!allowedProtocols.includes(parsedUrl.protocol)) {
    throw new Error(
      `Invalid environment configuration: ${label} must use one of: ${allowedProtocols.join(", ")}`
    );
  }

  if (!parsedUrl.hostname) {
    throw new Error(`Invalid environment configuration: ${label} must include a hostname`);
  }

  return trimmed;
}

const booleanString = (defaultVal) =>
  z
    .preprocess(
      (v) => (typeof v === "string" ? v.trim().toLowerCase() : typeof v === "boolean" ? String(v) : v),
      z.enum(["true", "false"]).default(defaultVal)
    )
    .transform((v) => v === "true");

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  CORS_ORIGINS: z.string().optional(),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),

  DATABASE_URL: z.string().optional(),
  DATABASE_MIGRATION_URL: z.string().optional(),
  DATABASE_SSL: booleanString("true"),
  DATABASE_SSL_CA_PATH: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
  DATABASE_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(5000),
  DATABASE_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
  DATABASE_QUERY_TIMEOUT_MS: z.coerce.number().int().min(500).max(120000).default(10000),

  SUPABASE_URL: z.string().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  ADMIN_SESSION_SECRET: z.string().optional(),
  ADMIN_SESSION_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(480),
  ADMIN_LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100).default(10),

  EMAIL_MODE: z.enum(["mock", "resend", "gmail"]).default("mock"),
  EMAIL_WORKER_ENABLED: booleanString("false"),
  GMAIL_QUEUE_ONLY: booleanString("false"),
  EMAIL_WORKER_POLL_MS: z.coerce.number().int().min(500).max(300000).default(5000),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM: z.string().optional(),
  RESEND_WEBHOOK_SECRET: z.string().optional()
});

/**
 * Parses and validates environment variables for the backend service.
 */
export function parseEnv(sourceEnv = process.env) {
  const parsed = rawEnvSchema.safeParse(sourceEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "ENV"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const data = parsed.data;
  const gmailUser=sourceEnv.GMAIL_USER?.trim();
  const gmailPassword=sourceEnv.GMAIL_APP_PASSWORD?.replace(/\s/g,"");
  const gmailLimit=Number(sourceEnv.GMAIL_DAILY_LIMIT || 150);
  if (data.GMAIL_QUEUE_ONLY && (data.EMAIL_MODE !== "gmail" || data.EMAIL_WORKER_ENABLED || gmailPassword))
    throw Error("GMAIL_QUEUE_ONLY requires gmail mode, a disabled worker and no Gmail password");
  if(data.EMAIL_MODE==="gmail" && !data.GMAIL_QUEUE_ONLY && (!/^[a-z0-9._+%-]+@gmail\.com$/i.test(gmailUser || "") || !gmailPassword || !Number.isInteger(gmailLimit) || gmailLimit<1 || gmailLimit>350))
    throw Error("Gmail needs GMAIL_USER, GMAIL_APP_PASSWORD and a daily limit of 1–350");
  const releaseAt=sourceEnv.PASS_RELEASE_AT;
  if(releaseAt && (!Number.isFinite(Date.parse(releaseAt)) || !/(Z|[+-]\d\d:\d\d)$/.test(releaseAt))) throw Error("Use ISO date with timezone for PASS_RELEASE_AT");
  const rawCors = data.CORS_ORIGINS !== undefined ? data.CORS_ORIGINS.trim() : "";

  if (data.NODE_ENV === "production" && !rawCors) {
    throw new Error("Invalid environment configuration: CORS_ORIGINS is required in production");
  }

  const originsSource = rawCors || DEV_DEFAULT_CORS;
  const corsOrigins = originsSource
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (!corsOrigins.length) {
    throw new Error("Invalid environment configuration: CORS_ORIGINS must include at least one valid origin");
  }

  if (data.NODE_ENV === "production" && corsOrigins.includes("*")) {
    throw new Error("Invalid environment configuration: wildcard CORS_ORIGINS ('*') is not permitted in production");
  }

  if (data.NODE_ENV === "production" && !data.DATABASE_SSL) {
    throw new Error("Invalid environment configuration: DATABASE_SSL must remain enabled in production");
  }

  const databaseUrl = validateOptionalUrl("DATABASE_URL", data.DATABASE_URL, [
    "postgres:",
    "postgresql:"
  ]);
  const databaseMigrationUrl = validateOptionalUrl(
    "DATABASE_MIGRATION_URL",
    data.DATABASE_MIGRATION_URL,
    ["postgres:", "postgresql:"]
  );
  const databaseSslCaPath = data.DATABASE_SSL_CA_PATH ? data.DATABASE_SSL_CA_PATH.trim() || null : null;

  const supabaseUrl = validateOptionalUrl("SUPABASE_URL", data.SUPABASE_URL, [
    "https:",
    "http:"
  ]);
  const supabaseAnonKey = data.SUPABASE_ANON_KEY ? data.SUPABASE_ANON_KEY.trim() || null : null;

  const rawSessionSecret = data.ADMIN_SESSION_SECRET ? data.ADMIN_SESSION_SECRET.trim() : "";
  if (data.NODE_ENV === "production" && rawSessionSecret.length < 32) {
    throw new Error(
      "Invalid environment configuration: ADMIN_SESSION_SECRET (>= 32 characters) is required in production"
    );
  }
  const adminSessionSecret =
    rawSessionSecret.length >= 16 ? rawSessionSecret : EPHEMERAL_DEV_SESSION_SECRET;

  const resendApiKey = data.RESEND_API_KEY ? data.RESEND_API_KEY.trim() || null : null;
  const resendFrom = data.RESEND_FROM ? data.RESEND_FROM.trim() || null : null;
  const resendWebhookSecret = data.RESEND_WEBHOOK_SECRET
    ? data.RESEND_WEBHOOK_SECRET.trim() || null
    : null;

  if (data.EMAIL_MODE === "resend" && (!resendApiKey || !resendFrom)) {
    throw new Error(
      "Invalid environment configuration: RESEND_API_KEY and RESEND_FROM are required when EMAIL_MODE=resend"
    );
  }

  return Object.freeze({
    nodeEnv: data.NODE_ENV,
    isProduction: data.NODE_ENV === "production",
    isTest: data.NODE_ENV === "test",
    port: data.PORT,
    corsOrigins,
    logLevel: data.LOG_LEVEL,
    rateLimitWindowMs: data.RATE_LIMIT_WINDOW_MS,
    rateLimitMax: data.RATE_LIMIT_MAX,

    databaseUrl,
    databaseMigrationUrl,
    databaseSsl: data.DATABASE_SSL,
    databaseSslCaPath,
    databasePoolMax: data.DATABASE_POOL_MAX,
    databaseConnectionTimeoutMs: data.DATABASE_CONNECTION_TIMEOUT_MS,
    databaseIdleTimeoutMs: data.DATABASE_IDLE_TIMEOUT_MS,
    databaseQueryTimeoutMs: data.DATABASE_QUERY_TIMEOUT_MS,

    supabaseUrl,
    supabaseAnonKey,
    adminSessionSecret,
    adminSessionTtlMinutes: data.ADMIN_SESSION_TTL_MINUTES,
    adminLoginRateLimitMax: data.ADMIN_LOGIN_RATE_LIMIT_MAX,

    finalist: sourceEnv.FINALIST_MODE !== "false" && (data.NODE_ENV!=="test" || sourceEnv.FINALIST_MODE==="true"),
    roster:sourceEnv.FINALIST_CSV, reporting:sourceEnv.REPORTING_INSTRUCTIONS, releaseAt,
    gmailUser, gmailPassword, gmailLimit,
    emailMode: data.EMAIL_MODE,
    gmailQueueOnly: data.GMAIL_QUEUE_ONLY,
    emailWorkerEnabled: data.EMAIL_WORKER_ENABLED,
    emailWorkerPollMs: data.EMAIL_WORKER_POLL_MS,
    resendApiKey,
    resendFrom,
    resendWebhookSecret
  });
}

export const env = parseEnv();
