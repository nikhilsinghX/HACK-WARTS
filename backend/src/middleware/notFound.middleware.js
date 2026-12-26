import { AppError } from "../utils/AppError.js";

/**
 * Forwards unmatched routes as structured 404 operational errors.
 */
export function notFoundMiddleware(req, _res, next) {
  const cleanPath = (req.originalUrl || req.url || "/").split("?")[0];
  next(new AppError(`Route ${req.method} ${cleanPath} was not found`, 404, "ROUTE_NOT_FOUND"));
}
