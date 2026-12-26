import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { closeRuntimePool, getRuntimePool } from "./database/pool.js";
import { createEmailSender } from "./services/email.service.js";
import { createEmailWorker } from "./services/emailWorker.js";
import { createLogger } from "./utils/logger.js";

const logger = createLogger(env.logLevel);

function startServer() {
  try {
    const pool = env.databaseUrl ? getRuntimePool(env, logger) : null;
    const app = createApp(env, { logger, pool });

    const emailSender = createEmailSender(env, { logger });
    const emailWorker = createEmailWorker({
      getPool: () => pool,
      emailSender,
      config: env,
      logger
    });

    const server = app.listen(env.port, () => {
      logger.info(
        {
          port: env.port,
          nodeEnv: env.nodeEnv,
          databaseConfigured: Boolean(env.databaseUrl),
          emailMode: env.emailMode,
          emailWorkerEnabled: Boolean(pool && env.emailWorkerEnabled),
          rateLimitWindowMs: env.rateLimitWindowMs,
          rateLimitMax: env.rateLimitMax
        },
        "Hackwarts backend server started"
      );
      if (pool && env.emailWorkerEnabled) {
        emailWorker.start();
      }
    });

    server.on("error", async (err) => {
      logger.fatal({ err, port: env.port }, "Backend server failed to bind or encountered a fatal error");
      await emailWorker.stop().catch(() => {});
      await closeRuntimePool(logger).catch(() => {});
      process.exit(1);
    });

    const shutdown = (signal) => {
      logger.info({ signal }, "Graceful shutdown initiated");
      const forceTimer = setTimeout(() => {
        logger.error("Forced shutdown after timeout");
        process.exit(1);
      }, 10000);
      forceTimer.unref();

      server.close(async (closeErr) => {
        await emailWorker.stop().catch(() => {});
        try {
          await closeRuntimePool(logger);
        } catch {
          // Logged by closeRuntimePool
        }
        clearTimeout(forceTimer);
        if (closeErr) {
          logger.error({ err: closeErr }, "Error while closing HTTP server");
          process.exit(1);
        }
        logger.info("Hackwarts backend server stopped cleanly");
        process.exit(0);
      });
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (err) {
    logger.fatal({ err }, "Failed to initialize backend server");
    process.exit(1);
  }
}

startServer();
