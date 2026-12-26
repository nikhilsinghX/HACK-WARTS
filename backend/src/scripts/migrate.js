import { env } from "../config/env.js";
import { createMigrationPool } from "../database/pool.js";
import { getMigrationStatus, runPendingMigrations } from "../database/migrator.js";

const isStatusOnly = process.argv.includes("--status");

async function main() {
  if (!env.databaseMigrationUrl) {
    console.error(
      "DATABASE_MIGRATION_URL is not configured. Keep privileged migration credentials separate from DATABASE_URL."
    );
    process.exitCode = 1;
    return;
  }

  const pool = createMigrationPool(env);
  let client;
  try {
    client = await pool.connect();

    if (isStatusOnly) {
      const status = await getMigrationStatus(client);
      console.log(JSON.stringify({ success: true, migrations: status }, null, 2));
      return;
    }

    const summary = await runPendingMigrations(client);
    console.log(JSON.stringify({ success: true, ...summary }, null, 2));
  } catch (err) {
    const safeMessage = err && err.message ? err.message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "[REDACTED_URI]") : "Migration failed";
    console.error(JSON.stringify({ success: false, error: safeMessage }));
    process.exitCode = 1;
  } finally {
    if (client) client.release();
    await pool.end().catch(() => {});
  }
}

main();
