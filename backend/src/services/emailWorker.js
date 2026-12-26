import {
  claimDueEmailJobs,
  deferEmailJobDeliveryModeMismatch,
  markEmailJobFailed,
  markEmailJobSent,
  recoverStaleProcessingJobs
} from "../repositories/emailJobs.repository.js";
import { recordAuditLog } from "../repositories/audit.repository.js";

/**
 * Managed PostgreSQL-backed persistent email worker with SKIP LOCKED concurrency safety
 * and graceful shutdown synchronization.
 */
export function createEmailWorker({ getPool, emailSender, config, logger = null }) {
  let timer = null;
  let running = false;
  let activeCycle = null;
  const workerId = `hw-worker-${process.pid}`;

  async function runCycle() {
    if (activeCycle) return activeCycle;

    activeCycle = (async () => {
      const pool = getPool();
      if (!pool) return { processed: 0, skipped: "no_pool" };

      await recoverStaleProcessingJobs(pool, { staleSeconds: 300 }).catch(() => 0);
      const workerMode = ["resend","gmail"].includes(config.emailMode) ? config.emailMode : "mock";
      const jobs = await claimDueEmailJobs(pool, { workerId, batchSize: workerMode==="gmail" ? 1 : 5, workerMode });
      let sentCount = 0;

      for (const job of jobs) {
        try {
          const delivered = await emailSender.deliverJob(pool, job);
          await markEmailJobSent(pool, {
            jobId: job.id,
            provider: delivered.provider,
            providerMessageId: delivered.providerMessageId
          });
          if (job.job_type === "inquiry_reply" && job.payload?.contactMessageId) {
            await recordAuditLog(pool, {
              actorAdminId: job.payload.adminId || null,
              action: delivered.provider === "mock" ? "inquiry_reply.simulated" : "inquiry_reply.processed",
              targetType: "contact_message",
              targetId: job.payload.contactMessageId,
              summary: { emailJobId: job.id, provider: delivered.provider },
              requestId: null
            }).catch(() => {});
          }
          sentCount++;
        } catch (err) {
          if (err?.deferModeMismatch) {
            await deferEmailJobDeliveryModeMismatch(pool, {
              jobId: job.id,
              reason: err.message
            });
            if (logger && typeof logger.warn === "function") {
              logger.warn(
                { jobId: job.id, code: err.code },
                "Job deferred by delivery policy"
              );
            }
            continue;
          }
          await markEmailJobFailed(pool, {
            jobId: job.id,
            attempts: job.attempts,
            maxAttempts: job.max_attempts,
            errorMessage: err?.message || "Email delivery failed",
            forceDeadLetter: Boolean(err?.nonRetriable)
          });
          if (job.job_type === "inquiry_reply" && job.payload?.contactMessageId) {
            await recordAuditLog(pool, {
              actorAdminId: job.payload.adminId || null,
              action: "inquiry_reply.failed",
              targetType: "contact_message",
              targetId: job.payload.contactMessageId,
              summary: { emailJobId: job.id, terminal: Boolean(err?.nonRetriable || job.attempts >= job.max_attempts) },
              requestId: null
            }).catch(() => {});
          }
          if (logger && typeof logger.warn === "function") {
            logger.warn(
              { jobId: job.id, attempts: job.attempts, maxAttempts: job.max_attempts },
              "Email job attempt failed; scheduled retry or dead-letter"
            );
          }
        }
      }

      return { processed: jobs.length, sent: sentCount };
    })();

    try {
      return await activeCycle;
    } finally {
      activeCycle = null;
    }
  }

  function start() {
    if (running || !config.emailWorkerEnabled) return;
    running = true;
    const pollMs = config.emailWorkerPollMs || 5000;
    timer = setInterval(() => {
      runCycle().catch((err) => {
        if (logger && typeof logger.error === "function") {
          logger.error({ errMessage: err?.message }, "Email worker poll error");
        }
      });
    }, pollMs);
    if (typeof timer.unref === "function") timer.unref();
  }

  async function stop() {
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (activeCycle) {
      await activeCycle.catch(() => {});
    }
  }

  return { start, stop, runCycle };
}
