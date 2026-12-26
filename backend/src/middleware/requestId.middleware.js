import crypto from "node:crypto";

const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Assigns a unique request ID to each request and returns it via X-Request-Id.
 */
export function requestIdMiddleware(req, res, next) {
  const incoming = req.get("x-request-id");
  const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();
  req.id = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
}
