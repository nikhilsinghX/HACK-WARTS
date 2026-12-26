import { Router } from "express";
import { createAdminRouter } from "./admin.routes.js";
import { createAdminAuthRouter } from "./adminAuth.routes.js";
import { createContactRouter } from "./contact.routes.js";
import { createEventRouter } from "./event.routes.js";
import healthRoutes from "./health.routes.js";
import { createReadinessRouter } from "./readiness.routes.js";
import { createRegistrationRouter } from "./registration.routes.js";
import { createTracksRouter } from "./tracks.routes.js";
import { createWebhookRouter } from "./webhook.routes.js";

/**
 * Creates the top-level /api router.
 */
export function createApiRouter({
  checkReadiness,
  getPool = () => null,
  config,
  authProvider,
  requireAdminAuth,
  requireCsrf,
  loginLimitMax,
  registrationOptions = {},
  adminOptions = {}
} = {}) {
  const router = Router();
  router.use("/health", healthRoutes);
  if (typeof checkReadiness === "function") {
    router.use("/ready", createReadinessRouter(checkReadiness));
  }
  router.use("/event", createEventRouter(getPool));
  router.use("/tracks", createTracksRouter(getPool));
  router.use("/registrations", createRegistrationRouter(getPool, {
    finalist: config?.finalist ? config : null,
    ...registrationOptions,
    emailMode: registrationOptions.emailMode ?? config?.emailMode ?? "mock"
  }));
  router.use("/contact", createContactRouter(getPool));

  if (requireAdminAuth && requireCsrf && config) {
    router.use(
      "/admin/auth",
      createAdminAuthRouter({
        getPool,
        config,
        authProvider,
        requireAdminAuth,
        requireCsrf,
        loginLimitMax
      })
    );
    router.use(
      "/admin",
      createAdminRouter({
        getPool,
        config,
        requireAdminAuth,
        requireCsrf,
        adminOptions
      })
    );
    router.use("/webhooks", createWebhookRouter({ getPool, config }));
  }

  return router;
}
