import { AppError } from "../utils/AppError.js";

/**
 * Handles GET /api/ready using the restricted runtime database connection.
 * Never discloses internal database errors, connection strings, hosts, or SQL details.
 */
export function createReadinessController(checkReadinessFn) {
  return async function getReady(req, res, next) {
    try {
      const result = await checkReadinessFn({ logger: req.log });
      if (result && result.ready) {
        return res.status(200).json({
          success: true,
          status: "ready",
          database: "connected"
        });
      }

      return next(new AppError("Database service is not ready", 503, "SERVICE_UNAVAILABLE"));
    } catch {
      return next(new AppError("Database service is not ready", 503, "SERVICE_UNAVAILABLE"));
    }
  };
}
