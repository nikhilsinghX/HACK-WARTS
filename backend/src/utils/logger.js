import pino from "pino";
import pinoHttp from "pino-http";

function sanitizePath(url) {
  if (typeof url !== "string") return "/";
  return url.split("?")[0] || "/";
}

/**
 * Creates a configured Pino logger with sensitive field redaction.
 */
export function createLogger(level = "info") {
  return pino({
    level,
    base: { service: "hackwarts-backend" },
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "res.headers['set-cookie']",
        "*.password",
        "*.token",
        "*.secret"
      ],
      censor: "[REDACTED]"
    }
  });
}

/**
 * Creates structured HTTP request logging middleware using sanitized request paths.
 */
export function createHttpLogger(logger) {
  return pinoHttp({
    logger,
    genReqId: (req) => req.id,
    customProps: (req) => ({ requestId: req.id }),
    serializers: {
      req: (req) => ({
        id: req.id,
        method: req.method,
        path: sanitizePath(req.originalUrl || req.url)
      }),
      res: (res) => ({
        statusCode: res.statusCode
      })
    },
    customSuccessMessage: (req, res) => `${req.method} ${sanitizePath(req.originalUrl || req.url)} -> ${res.statusCode}`,
    customErrorMessage: (req, res) => `${req.method} ${sanitizePath(req.originalUrl || req.url)} -> ${res.statusCode}`
  });
}
