import { env } from "../config/env.js";
import { checkDatabaseReadiness, closeRuntimePool, getRuntimePool } from "../database/pool.js";
import { createLogger } from "../utils/logger.js";

const logger = createLogger(env.logLevel);

async function main() {
  if (!env.databaseUrl) {
    console.error("DATABASE_URL is not configured in backend/.env");
    process.exitCode = 1;
    return;
  }

  const pool = getRuntimePool(env, logger);
  try {
    const result = await checkDatabaseReadiness(env, { pool, logger });
    if (result.ready) {
      console.log(JSON.stringify({ success: true, status: "ready", database: "connected" }));
      return;
    }

    console.error(
      JSON.stringify({
        success: false,
        status: "not_ready",
        reason: result.reason || "unavailable"
      })
    );
    process.exitCode = 1;
  } finally {
    await closeRuntimePool(logger).catch(() => {});
  }
}

main();
