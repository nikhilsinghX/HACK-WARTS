import pg from "pg";
import { buildPoolConfig } from "../config/database.js";
import { verifyReadinessQueries } from "../repositories/readiness.repository.js";

const { Pool } = pg;

export const REQUIRED_MIGRATIONS = Object.freeze([
  "001_initial_schema",
  "002_seed_reference_data",
  "003_roles_and_rls",
  "004_registration_engine",
  "005_organizer_and_delivery",
  "006_single_super_admin_role",
  "007_owl_post_metadata",
  "008_owl_post_direct_replies",
  "009_finalists"
]);

let runtimePool = null;
let runtimePoolSignature = null;

function sanitizeErrorText(err) {
  const raw = err && typeof err.message === "string" ? err.message : "Database error";
  return raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "[REDACTED_URI]");
}

function getPoolSignature(config) {
  return [
    config.databaseUrl ? "configured" : "none",
    config.databaseSsl,
    config.databaseSslCaPath || "",
    config.databasePoolMax,
    config.databaseConnectionTimeoutMs,
    config.databaseIdleTimeoutMs,
    config.databaseQueryTimeoutMs
  ].join("|");
}

/**
 * Returns the singleton runtime PostgreSQL Pool instance for the application process.
 * Returns null cleanly when DATABASE_URL is not configured.
 */
export function getRuntimePool(config, logger = null, PoolCtor = Pool) {
  if (!config || !config.databaseUrl) {
    return null;
  }

  const sig = getPoolSignature(config);
  if (runtimePool && runtimePoolSignature === sig) {
    return runtimePool;
  }

  const poolConfig = buildPoolConfig(config, { role: "runtime" });
  const pool = new PoolCtor(poolConfig);

  pool.on("error", (err) => {
    if (logger && typeof logger.error === "function") {
      logger.error({ code: err?.code, errMessage: sanitizeErrorText(err) }, "Unexpected idle PostgreSQL client error");
    }
  });

  runtimePool = pool;
  runtimePoolSignature = sig;
  return runtimePool;
}

/**
 * Gracefully drains and closes the shared runtime PostgreSQL pool if initialized.
 */
export async function closeRuntimePool(logger = null) {
  if (!runtimePool) return;
  const poolToClose = runtimePool;
  runtimePool = null;
  runtimePoolSignature = null;

  try {
    await poolToClose.end();
    if (logger && typeof logger.info === "function") {
      logger.info("PostgreSQL runtime connection pool closed cleanly");
    }
  } catch (err) {
    if (logger && typeof logger.error === "function") {
      logger.error({ code: err?.code, errMessage: sanitizeErrorText(err) }, "Error closing PostgreSQL connection pool");
    }
    throw err;
  }
}

/**
 * Executes a bounded parameterized readiness query verifying connectivity and applied migrations.
 * Never exposes connection strings, hostnames, SQL statements, or internal error messages to callers.
 */
export async function checkDatabaseReadiness(
  config,
  { pool: injectedPool = undefined, logger = null, requiredMigrations = REQUIRED_MIGRATIONS } = {}
) {
  if (!config || !config.databaseUrl) {
    return { ready: false, code: "DATABASE_UNAVAILABLE", reason: "not_configured" };
  }

  const pool = injectedPool !== undefined ? injectedPool : getRuntimePool(config, logger);
  if (!pool) {
    return { ready: false, code: "DATABASE_UNAVAILABLE", reason: "pool_unavailable" };
  }

  let client;
  try {
    client = await pool.connect();
    const verification = await verifyReadinessQueries(client, requiredMigrations);
    if (!verification.ok) {
      return {
        ready: false,
        code: "DATABASE_UNAVAILABLE",
        reason: "migrations_pending",
        missingCount: verification.missing.length
      };
    }

    return { ready: true, status: "ready", database: "connected" };
  } catch (err) {
    if (logger && typeof logger.warn === "function") {
      logger.warn(
        { pgCode: err?.code, errMessage: sanitizeErrorText(err) },
        "PostgreSQL readiness probe failed"
      );
    }
    return { ready: false, code: "DATABASE_UNAVAILABLE", reason: "probe_failed" };
  } finally {
    if (client && typeof client.release === "function") {
      client.release();
    }
  }
}

/**
 * Creates an isolated short-lived pool using the privileged migration connection string (scripts only).
 */
export function createMigrationPool(config, PoolCtor = Pool) {
  const poolConfig = buildPoolConfig(config, { role: "migration" });
  return new PoolCtor(poolConfig);
}
