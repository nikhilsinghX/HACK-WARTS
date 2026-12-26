import { Router } from "express";
import rateLimit from "express-rate-limit";
import { createAuthController } from "../controllers/auth.controller.js";
import { AppError } from "../utils/AppError.js";

export function createAdminAuthRouter({ getPool, config, authProvider, requireAdminAuth, requireCsrf, loginLimitMax }) {
  const router = Router();
  const controller = createAuthController({ getPool, config, authProvider });

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    next();
  });

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: loginLimitMax ?? config.adminLoginRateLimitMax,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler(_req, _res, next) {
      next(
        new AppError(
          "Too many login attempts; please wait before trying again",
          429,
          "AUTH_RATE_LIMIT_EXCEEDED"
        )
      );
    }
  });

  router.post("/login", loginLimiter, controller.login);
  router.post("/logout", requireAdminAuth, requireCsrf, controller.logout);
  router.get("/me", requireAdminAuth, controller.me);

  return router;
}
