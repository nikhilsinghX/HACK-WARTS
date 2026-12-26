import { getPermissionsForRole, ORGANIZER_ROLES } from "../config/permissions.js";
import { recordAuditLog } from "../repositories/audit.repository.js";
import {
  createAdminSession,
  findActiveOrganizerById,
  findValidSessionWithAdmin,
  revokeAdminSession
} from "../repositories/auth.repository.js";
import { AppError } from "../utils/AppError.js";
import {
  createSignedSession,
  generateCsrfToken,
  verifySignedSessionCookie
} from "../utils/sessionToken.js";
import { validateOrganizerLogin } from "../validators/auth.validator.js";

/**
 * Authenticates an existing organizer via Supabase Auth + active admin_profiles record.
 */
export async function loginOrganizer({ pool, config, authProvider, body, requestId }) {
  if (!pool) {
    throw new AppError("Database service is unavailable", 503, "SERVICE_UNAVAILABLE");
  }
  if (!authProvider) {
    throw new AppError("Organizer authentication provider is not configured", 503, "AUTH_UNAVAILABLE");
  }

  const validated = validateOrganizerLogin(body);
  if (!validated.success) {
    throw new AppError(
      validated.errors[0]?.message || "Invalid login credentials format",
      400,
      "VALIDATION_ERROR",
      true,
      validated.errors
    );
  }

  const { email, password } = validated.data;
  const authResult = await authProvider.signInWithPassword({ email, password });

  if (authResult?.error || !authResult?.data?.user?.id) {
    throw new AppError("Invalid organizer email or password", 401, "INVALID_CREDENTIALS");
  }

  const authUser = authResult.data.user;
  const organizer = await findActiveOrganizerById(pool, authUser.id);
  if (!organizer || !organizer.is_active || !ORGANIZER_ROLES.includes(organizer.role)) {
    await recordAuditLog(pool, {
      actorAdminId: organizer ? organizer.id : null,
      action: "admin.login_denied",
      targetType: "admin_profile",
      targetId: organizer ? organizer.id : authUser.id,
      summary: { reason: organizer ? "inactive_or_invalid_role" : "not_provisioned" },
      requestId
    }).catch(() => {});

    throw new AppError("Organizer account is not authorized for dashboard access", 403, "FORBIDDEN");
  }

  const session = createSignedSession(config.adminSessionSecret);
  const csrfToken = generateCsrfToken();
  const expiresAt = new Date(Date.now() + config.adminSessionTtlMinutes * 60 * 1000);

  await createAdminSession(pool, {
    adminId: organizer.id,
    tokenHash: session.tokenHash,
    expiresAt: expiresAt.toISOString()
  });

  await recordAuditLog(pool, {
    actorAdminId: organizer.id,
    action: "admin.login",
    targetType: "admin_profile",
    targetId: organizer.id,
    summary: { role: organizer.role },
    requestId
  }).catch(() => {});

  return {
    admin: {
      id: organizer.id,
      email: organizer.email,
      displayName: organizer.display_name,
      role: organizer.role,
      permissions: getPermissionsForRole(organizer.role)
    },
    sessionCookieValue: session.cookieValue,
    csrfToken,
    expiresAt: expiresAt.toISOString()
  };
}

/**
 * Verifies either signed server-side cookie session or trusted Supabase Bearer access token.
 */
export async function authenticateAdminRequest({
  pool,
  config,
  authProvider,
  sessionCookie,
  bearerToken
}) {
  if (!pool) {
    throw new AppError("Database service is unavailable", 503, "SERVICE_UNAVAILABLE");
  }

  if (sessionCookie) {
    const tokenHash = verifySignedSessionCookie(sessionCookie, config.adminSessionSecret);
    if (!tokenHash) {
      throw new AppError("Invalid authentication session", 401, "UNAUTHORIZED");
    }

    const row = await findValidSessionWithAdmin(pool, tokenHash);
    if (!row || row.revoked_at) {
      throw new AppError("Authentication session is missing or revoked", 401, "UNAUTHORIZED");
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      throw new AppError("Authentication session has expired", 401, "SESSION_EXPIRED");
    }
    if (!row.is_active || !ORGANIZER_ROLES.includes(row.role)) {
      throw new AppError("Organizer account is disabled", 403, "ACCOUNT_DISABLED");
    }

    return {
      viaCookie: true,
      sessionTokenHash: tokenHash,
      admin: {
        id: row.admin_id,
        email: row.email,
        displayName: row.display_name,
        role: row.role,
        permissions: getPermissionsForRole(row.role)
      }
    };
  }

  if (bearerToken) {
    if (!authProvider) {
      throw new AppError("Authentication provider is not configured", 503, "AUTH_UNAVAILABLE");
    }
    const userRes = await authProvider.getUser(bearerToken);
    if (userRes?.error || !userRes?.data?.user?.id) {
      throw new AppError("Invalid or expired access token", 401, "UNAUTHORIZED");
    }

    const organizer = await findActiveOrganizerById(pool, userRes.data.user.id);
    if (!organizer || !organizer.is_active || !ORGANIZER_ROLES.includes(organizer.role)) {
      throw new AppError("Organizer privileges required", 403, "FORBIDDEN");
    }

    return {
      viaCookie: false,
      sessionTokenHash: null,
      admin: {
        id: organizer.id,
        email: organizer.email,
        displayName: organizer.display_name,
        role: organizer.role,
        permissions: getPermissionsForRole(organizer.role)
      }
    };
  }

  throw new AppError("Organizer authentication is required", 401, "UNAUTHORIZED");
}

/**
 * Revokes an active server-side session on logout and records audit event.
 */
export async function logoutOrganizer({ pool, config, sessionCookie, adminId, requestId }) {
  if (!pool) return;

  const tokenHash = sessionCookie
    ? verifySignedSessionCookie(sessionCookie, config.adminSessionSecret)
    : null;

  if (tokenHash) {
    const revoked = await revokeAdminSession(pool, tokenHash);
    if (revoked) {
      await recordAuditLog(pool, {
        actorAdminId: revoked.admin_id || adminId || null,
        action: "admin.logout",
        targetType: "admin_session",
        targetId: revoked.id,
        summary: {},
        requestId
      }).catch(() => {});
    }
  } else if (adminId) {
    await recordAuditLog(pool, {
      actorAdminId: adminId,
      action: "admin.logout",
      targetType: "admin_profile",
      targetId: adminId,
      summary: { mode: "bearer" },
      requestId
    }).catch(() => {});
  }
}
