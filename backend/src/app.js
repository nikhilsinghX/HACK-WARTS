import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { env as defaultEnv } from "./config/env.js";
import { createSupabaseAuthProvider } from "./config/supabase.js";
import { checkDatabaseReadiness, getRuntimePool } from "./database/pool.js";
import { createRequireAdminAuth, createRequireCsrf } from "./middleware/auth.middleware.js";
import { createStaticFrontendMiddleware } from "./middleware/staticFrontend.middleware.js";
import { createApiRouter } from "./routes/index.js";
import { createErrorMiddleware } from "./middleware/error.middleware.js";
import { notFoundMiddleware } from "./middleware/notFound.middleware.js";
import { requestIdMiddleware } from "./middleware/requestId.middleware.js";
import { AppError } from "./utils/AppError.js";
import { createHttpLogger, createLogger } from "./utils/logger.js";

/**
 * Builds and configures the Express application without opening a network port.
 */
export function createApp(config = defaultEnv, overrides = {}) {
  const app = express();
  const logger =
    overrides.logger ||
    createLogger(config.isTest && config.logLevel === "info" ? "silent" : config.logLevel);

  app.disable("x-powered-by");

  // Explicit reverse proxy trust for Render deployment (1 proxy hop in production; disabled locally)
  app.set("trust proxy", overrides.trustProxy ?? (config.isProduction ? 1 : false));

  app.use(requestIdMiddleware);
  app.use(createHttpLogger(logger));
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
          imgSrc: ["'self'", "data:", "blob:"],
          mediaSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: config.isProduction ? [] : null
        }
      }
    })
  );

  const allowedOrigins = new Set(config.corsOrigins || []);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          return callback(null, true);
        }
        return callback(
          new AppError("Origin is not permitted by CORS policy", 403, "CORS_NOT_ALLOWED")
        );
      },
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"],
      maxAge: 600
    })
  );

  app.use(
    express.json({
      limit: overrides.jsonLimit || "100kb",
      verify(req, _res, buf) {
        if (req.originalUrl && req.originalUrl.startsWith("/api/webhooks/")) {
          req.rawBody = buf.toString("utf8");
        }
      }
    })
  );

  const apiLimiter = rateLimit({
    // Render probes this DB-free endpoint every few seconds, even during check-in.
    skip: (req) => (req.method === "GET" || req.method === "HEAD") && /^\/health\/?$/.test(req.path),
    windowMs: overrides.rateLimitWindowMs ?? config.rateLimitWindowMs,
    limit: overrides.rateLimitMax ?? config.rateLimitMax,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler(_req, _res, next) {
      next(new AppError("Too many requests, please try again later", 429, "RATE_LIMIT_EXCEEDED"));
    }
  });
  // Isolate gate traffic on shared venue Wi-Fi. Authentication and CSRF still apply.
  const gateLimiter=rateLimit({windowMs:60000,limit:360,standardHeaders:"draft-7",legacyHeaders:false});
  app.use("/api", (req,res,next)=>/^\/admin\/attendance(?:\/(?:verify|check-in))?\/?$/.test(req.path)
    ? gateLimiter(req,res,next) : apiLimiter(req,res,next));

  const getPool = () =>
    overrides.pool !== undefined ? overrides.pool : getRuntimePool(config, logger);

  const authProvider =
    overrides.authProvider !== undefined
      ? overrides.authProvider
      : createSupabaseAuthProvider(config);

  const requireAdminAuth = createRequireAdminAuth({ getPool, config, authProvider });
  const requireCsrf = createRequireCsrf(config);

  const checkReadiness = ({ logger: reqLogger } = {}) => {
    if (typeof overrides.readinessCheck === "function") {
      return overrides.readinessCheck({ config, logger: reqLogger || logger });
    }
    return checkDatabaseReadiness(config, {
      pool: getPool(),
      logger: reqLogger || logger
    });
  };

  app.use(
    "/api",
    createApiRouter({
      checkReadiness,
      getPool,
      config,
      authProvider,
      requireAdminAuth,
      requireCsrf,
      loginLimitMax: overrides.loginLimitMax,
      registrationOptions: overrides.registrationOptions || {},
      adminOptions: overrides.adminOptions || {}
    })
  );
  if (overrides.serveFrontend !== false) {
    app.use(createStaticFrontendMiddleware(overrides.frontendRoot));
  }
  app.use(notFoundMiddleware);
  app.use(createErrorMiddleware(config.isProduction));

  return app;
}
