import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, "migrations");

// Fixed 32-bit advisory lock key protecting against concurrent migration execution
const MIGRATION_LOCK_KEY = 918273645;

export function computeMigrationChecksum(sqlContent) {
  return crypto.createHash("sha256").update(sqlContent, "utf8").digest("hex");
}

/**
 * Discovers ordered *.sql migration files and extracts their version identifiers.
 */
export async function listMigrationFiles(migrationsDir = DEFAULT_MIGRATIONS_DIR, fsApi = fs) {
  const entries = await fsApi.readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const files = [];
  for (const filename of sqlFiles) {
    const version = filename.replace(/\.sql$/i, "");
    const fullPath = path.join(migrationsDir, filename);
    const sql = await fsApi.readFile(fullPath, "utf8");
    files.push({
      version,
      filename,
      fullPath,
      sql,
      checksum: computeMigrationChecksum(sql)
    });
  }
  return files;
}

async function ensureMigrationsTable(client) {
  await client.query("CREATE SCHEMA IF NOT EXISTS hackwarts");
  await client.query(`
    CREATE TABLE IF NOT EXISTS hackwarts.schema_migrations (
      version TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

/**
 * Returns applied vs pending migrations without applying any changes.
 */
export async function getMigrationStatus(client, migrationsDir = DEFAULT_MIGRATIONS_DIR, fsApi = fs) {
  const files = await listMigrationFiles(migrationsDir, fsApi);

  const schemaCheck = await client.query(
    "SELECT to_regclass('hackwarts.schema_migrations') AS table_name"
  );
  const appliedMap = new Map();

  if (schemaCheck.rows?.[0]?.table_name) {
    const res = await client.query(
      "SELECT version, checksum, applied_at FROM hackwarts.schema_migrations ORDER BY version ASC"
    );
    for (const row of res.rows || []) {
      appliedMap.set(row.version, row);
    }
  }

  return files.map((file) => {
    const appliedRow = appliedMap.get(file.version);
    return {
      version: file.version,
      filename: file.filename,
      status: appliedRow ? "applied" : "pending",
      appliedAt: appliedRow ? appliedRow.applied_at : null,
      checksumMatch: appliedRow ? appliedRow.checksum === file.checksum : null
    };
  });
}

/**
 * Applies pending migrations sequentially inside individual transactions with advisory locking.
 */
export async function runPendingMigrations(client, migrationsDir = DEFAULT_MIGRATIONS_DIR, fsApi = fs) {
  const files = await listMigrationFiles(migrationsDir, fsApi);
  const applied = [];
  const skipped = [];

  await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
  try {
    await ensureMigrationsTable(client);

    const existingRes = await client.query(
      "SELECT version, checksum FROM hackwarts.schema_migrations ORDER BY version ASC"
    );
    const existingMap = new Map((existingRes.rows || []).map((r) => [r.version, r.checksum]));

    for (const file of files) {
      const priorChecksum = existingMap.get(file.version);
      if (priorChecksum) {
        if (priorChecksum !== file.checksum) {
          throw new Error(
            `Checksum mismatch for already-applied migration ${file.filename}; aborting rather than mutating history`
          );
        }
        skipped.push(file.version);
        continue;
      }

      await client.query("BEGIN");
      try {
        await client.query(file.sql);
        await client.query(
          "INSERT INTO hackwarts.schema_migrations (version, checksum) VALUES ($1, $2)",
          [file.version, file.checksum]
        );
        await client.query("COMMIT");
        applied.push(file.version);
      } catch (err) {
        await client.query("ROLLBACK");
        const safeMsg = err && err.message ? err.message : "SQL execution failed";
        throw new Error(`Migration ${file.filename} failed and rolled back: ${safeMsg}`);
      }
    }

    return { applied, skipped };
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]).catch(() => {});
  }
}
