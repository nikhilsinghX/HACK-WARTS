import fs from "node:fs";
import path from "node:path";

/**
 * Builds strict TLS configuration for PostgreSQL connections.
 * Never disables certificate verification (`rejectUnauthorized` is always true when SSL is enabled).
 */
export function buildSslConfig(config, fsModule = fs) {
  if (!config.databaseSsl) {
    if (config.isProduction) {
      throw new Error("TLS cannot be disabled for production PostgreSQL connections");
    }
    return false;
  }

  const ssl = { rejectUnauthorized: true };

  if (config.databaseSslCaPath) {
    const resolvedPath = path.resolve(config.databaseSslCaPath);
    let caContent;
    try {
      caContent = fsModule.readFileSync(resolvedPath, "utf8");
    } catch {
      throw new Error(`Unable to read PostgreSQL CA certificate file at DATABASE_SSL_CA_PATH (${resolvedPath})`);
    }
    if (!caContent || !caContent.includes("BEGIN CERTIFICATE")) {
      throw new Error(`File at DATABASE_SSL_CA_PATH (${resolvedPath}) does not contain a valid PEM certificate`);
    }
    ssl.ca = caContent;
  }

  return ssl;
}

/**
 * Builds node-postgres Pool options cleanly separated by role ("runtime" vs "migration").
 * Never falls back from missing DATABASE_URL to privileged DATABASE_MIGRATION_URL.
 */
export function buildPoolConfig(config, { role = "runtime", fsModule = fs } = {}) {
  const connectionString = role === "migration" ? config.databaseMigrationUrl : config.databaseUrl;
  if (!connectionString) {
    const varName = role === "migration" ? "DATABASE_MIGRATION_URL" : "DATABASE_URL";
    throw new Error(`${varName} is not configured`);
  }

  return {
    connectionString,
    max: role === "migration" ? 2 : config.databasePoolMax,
    connectionTimeoutMillis: config.databaseConnectionTimeoutMs,
    idleTimeoutMillis: config.databaseIdleTimeoutMs,
    query_timeout: config.databaseQueryTimeoutMs,
    allowExitOnIdle: role === "migration",
    ssl: buildSslConfig(config, fsModule)
  };
}
