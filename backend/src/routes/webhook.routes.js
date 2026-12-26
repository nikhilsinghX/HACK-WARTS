import { Router } from "express";
import { recordAuditLog } from "../repositories/audit.repository.js";
import { updateDeliveryStatusByProviderId } from "../repositories/emailJobs.repository.js";
import { verifyResendWebhookSignature } from "../services/email.service.js";
import { AppError } from "../utils/AppError.js";

/**
 * Verifies signed Resend webhook events (email.delivered, email.bounced, email.delivery_delayed).
 */
export function createWebhookRouter({ getPool, config }) {
  const router = Router();

  router.post("/resend", async (req, res, next) => {
    try {
      if (!config.resendWebhookSecret) {
        return next(new AppError("Webhook secret is not configured", 503, "WEBHOOK_UNAVAILABLE"));
      }
      const isValid = verifyResendWebhookSignature({
        rawBody: req.rawBody || JSON.stringify(req.body || {}),
        headers: req.headers,
        secret: config.resendWebhookSecret
      });
      if (!isValid) {
        return next(new AppError("Invalid webhook signature", 401, "INVALID_WEBHOOK_SIGNATURE"));
      }

      const pool = getPool();
      if (!pool) {
        return next(new AppError("Database service unavailable", 503, "SERVICE_UNAVAILABLE"));
      }

      const eventType = req.body?.type || "";
      const emailId = req.body?.data?.email_id;
      if (emailId && (eventType === "email.delivered" || eventType === "email.bounced")) {
        const updatedJob = await updateDeliveryStatusByProviderId(pool, {
          providerMessageId: emailId,
          delivered: eventType === "email.delivered"
        });
        if (updatedJob && updatedJob.job_type === "inquiry_reply" && updatedJob.payload?.contactMessageId) {
          await recordAuditLog(pool, {
            actorAdminId: updatedJob.payload.adminId || null,
            action: eventType === "email.delivered" ? "inquiry_reply.delivered" : "inquiry_reply.failed",
            targetType: "contact_message",
            targetId: updatedJob.payload.contactMessageId,
            summary: { emailJobId: updatedJob.id, webhookEvent: eventType },
            requestId: req.id
          }).catch(() => {});
        }
      }

      res.status(200).json({ success: true, received: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
