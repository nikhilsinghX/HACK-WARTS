import { hasPermission } from "../config/permissions.js";
import { authenticateAdminRequest } from "../services/auth.service.js";
import { AppError } from "../utils/AppError.js";
import { parseCookies } from "../utils/cookies.js";
import { safeEqualStrings } from "../utils/sessionToken.js";

export const ADMIN_SESSION_COOKIE = "hw_admin_session";
export const ADMIN_CSRF_COOKIE = "hw_csrf";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Authenticates organizer via signed HTTP-only session cookie or trusted Bearer token.
 */
export function createRequireAdminAuth({ getPool, config, authProvider }) {
  return async function requireAdminAuth(req, _res, next) {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const sessionCookie = cookies[ADMIN_SESSION_COOKIE] || null;
      const authHeader = req.get("authorization") || "";
      const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;

      const authResult = await authenticateAdminRequest({
        pool: getPool(),
        config,
        authProvider,
        sessionCookie,
        bearerToken
      });

      req.admin = authResult.admin;
      req.authViaCookie = authResult.viaCookie;
      req.cookies = cookies;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Enforces CSRF token & origin verification for cookie-authenticated mutating admin actions.
 */
export function createRequireCsrf(config) {
  const allowedOrigins = new Set(config.corsOrigins || []);

  return function requireCsrf(req, _res, next) {
    if (!req.authViaCookie || !UNSAFE_METHODS.has(req.method.toUpperCase())) {
      return next();
    }

    const origin = req.get("origin");
    if (origin) {
      const sameOrigin = `${req.protocol}://${req.get("host")}` === origin;
      if (!sameOrigin && !allowedOrigins.has(origin)) {
        return next(new AppError("Request origin rejected by CSRF policy", 403, "CSRF_VALIDATION_FAILED"));
      }
    }

    const cookies = req.cookies || parseCookies(req.headers.cookie);
    const cookieToken = cookies[ADMIN_CSRF_COOKIE];
    const headerToken = req.get("x-csrf-token");

    if (!cookieToken || !headerToken || !safeEqualStrings(cookieToken, headerToken)) {
      return next(new AppError("Missing or invalid CSRF token", 403, "CSRF_VALIDATION_FAILED"));
    }

    return next();
  };
}

/**
 * Enforces server-side RBAC permissions from Hackwarts_Business_Rule_Decisions.md.
 */
export function requirePermission(permission) {
  return function permissionGuard(req, _res, next) {
    if (!req.admin) {
      return next(new AppError("Authentication required", 401, "UNAUTHORIZED"));
    }
    if (!hasPermission(req.admin.role, permission)) {
      return next(
        new AppError(
          `Role '${req.admin.role}' does not have permission '${permission}'`,
          403,
          "FORBIDDEN"
        )
      );
    }
    return next();
  };
}
