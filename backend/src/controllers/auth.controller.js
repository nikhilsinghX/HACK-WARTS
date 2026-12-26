import { ADMIN_CSRF_COOKIE, ADMIN_SESSION_COOKIE } from "../middleware/auth.middleware.js";
import { loginOrganizer, logoutOrganizer } from "../services/auth.service.js";
import { parseCookies, serializeCookie } from "../utils/cookies.js";
import { generateCsrfToken } from "../utils/sessionToken.js";

export function createAuthController({ getPool, config, authProvider }) {
  const maxAgeSeconds = config.adminSessionTtlMinutes * 60;

  return {
    async login(req, res, next) {
      try {
        const result = await loginOrganizer({
          pool: getPool(),
          config,
          authProvider,
          body: req.body,
          requestId: req.id
        });

        const secureFlag = Boolean(config.isProduction || req.secure);
        res.setHeader("Set-Cookie", [
          serializeCookie(ADMIN_SESSION_COOKIE, result.sessionCookieValue, {
            httpOnly: true,
            sameSite: "Lax",
            path: "/",
            maxAge: maxAgeSeconds,
            secure: secureFlag
          }),
          serializeCookie(ADMIN_CSRF_COOKIE, result.csrfToken, {
            httpOnly: false,
            sameSite: "Lax",
            path: "/",
            maxAge: maxAgeSeconds,
            secure: secureFlag
          })
        ]);

        res.status(200).json({
          success: true,
          admin: result.admin,
          csrfToken: result.csrfToken,
          expiresAt: result.expiresAt
        });
      } catch (err) {
        next(err);
      }
    },

    async logout(req, res, next) {
      try {
        const cookies = req.cookies || parseCookies(req.headers.cookie);
        const sessionCookie = cookies[ADMIN_SESSION_COOKIE] || null;
        await logoutOrganizer({
          pool: getPool(),
          config,
          sessionCookie,
          adminId: req.admin ? req.admin.id : null,
          requestId: req.id
        });

        const secureFlag = Boolean(config.isProduction || req.secure);
        res.setHeader("Set-Cookie", [
          serializeCookie(ADMIN_SESSION_COOKIE, "", {
            httpOnly: true,
            sameSite: "Lax",
            path: "/",
            maxAge: 0,
            secure: secureFlag
          }),
          serializeCookie(ADMIN_CSRF_COOKIE, "", {
            httpOnly: false,
            sameSite: "Lax",
            path: "/",
            maxAge: 0,
            secure: secureFlag
          })
        ]);

        res.status(200).json({ success: true, message: "Signed out" });
      } catch (err) {
        next(err);
      }
    },

    async me(req, res) {
      const cookies = req.cookies || parseCookies(req.headers.cookie);
      let csrfToken = cookies[ADMIN_CSRF_COOKIE];
      if (!csrfToken && req.authViaCookie) {
        csrfToken = generateCsrfToken();
        res.setHeader(
          "Set-Cookie",
          serializeCookie(ADMIN_CSRF_COOKIE, csrfToken, {
            httpOnly: false,
            sameSite: "Lax",
            path: "/",
            maxAge: maxAgeSeconds,
            secure: Boolean(config.isProduction || req.secure)
          })
        );
      }
      res.status(200).json({
        success: true,
        admin: req.admin,
        csrfToken: csrfToken || null
      });
    }
  };
}
