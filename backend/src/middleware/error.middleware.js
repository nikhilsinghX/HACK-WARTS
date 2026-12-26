import { AppError } from "../utils/AppError.js";

/**
 * Centralized error-handling middleware returning normalized JSON errors without stack traces.
 */
export function createErrorMiddleware(isProduction = false) {
  return function errorMiddleware(err, req, res, _next) {
    let statusCode = 500;
    let code = "INTERNAL_SERVER_ERROR";
    let message = "An unexpected server error occurred";
    let details;

    if (err instanceof AppError) {
      statusCode = err.statusCode;
      code = err.code;
      message = err.message;
      details = err.details;
    } else if (err && err.type === "entity.parse.failed") {
      statusCode = 400;
      code = "INVALID_JSON";
      message = "Malformed JSON request body";
    } else if (err && (err.type === "entity.too.large" || err.status === 413)) {
      statusCode = 413;
      code = "PAYLOAD_TOO_LARGE";
      message = "Request body exceeds the maximum allowed size";
    } else if (err && err.name === "ZodError") {
      statusCode = 400;
      code = "VALIDATION_ERROR";
      message = "Request validation failed";
    } else if (err && typeof err.statusCode === "number" && err.statusCode >= 400 && err.statusCode < 500) {
      statusCode = err.statusCode;
      code = err.code || "BAD_REQUEST";
      message = err.message || "Invalid request";
    } else if (!isProduction && err && err.message && statusCode < 500) {
      message = err.message;
    }

    if (req.log && statusCode >= 500) {
      if (err instanceof AppError && err.isOperational) {
        req.log.warn({ code, statusCode, requestId: req.id }, message);
      } else {
        req.log.error({ err, requestId: req.id }, "Unhandled server error");
      }
    }

    const errorPayload = { code, message };
    if (details) {
      errorPayload.details = details;
    }

    res.status(statusCode).json({
      success: false,
      error: errorPayload,
      requestId: req.id || null
    });
  };
}
