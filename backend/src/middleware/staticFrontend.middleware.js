import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, "../../..");

const ALLOWED_HTML_ROUTES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/about.html", "about.html"],
  ["/event.html", "event.html"],
  ["/legends.html", "legends.html"],
  ["/register.html", "register.html"],
  ["/privacy.html", "privacy.html"],
  ["/admin", "admin.html"],
  ["/admin.html", "admin.html"]
]);

const ALLOWED_ASSET_MIME = new Map([
  [".css", "text/css; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".webp", "image/webp"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".ico", "image/x-icon"],
  [".mp3", "audio/mpeg"],
  [".mpeg", "audio/mpeg"],
  [".ogg", "audio/ogg"],
  [".wav", "audio/wav"]
]);

const ALLOWED_ASSET_PREFIXES = ["/css/", "/js/", "/assets/img/", "/assets/audio/", "/assets/favicon/"];

/**
 * Strictly serves ONLY explicitly allowlisted public HTML pages and frontend assets.
 * Denies access to backend/, .env*, .git/, tests/, markdown docs, package.json, and node_modules/.
 */
export function createStaticFrontendMiddleware(projectRoot = DEFAULT_PROJECT_ROOT) {
  const resolvedRoot = path.resolve(projectRoot);

  return function serveAllowlistedStatic(req, res, next) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return next();
    }

    let reqPath;
    try {
      reqPath = decodeURIComponent(req.path || "/");
    } catch {
      return next();
    }

    // Explicitly block hidden files/segments, backslashes, or null bytes
    if (reqPath.includes("\0") || reqPath.includes("\\") || reqPath.includes("..") || /\/\./.test(reqPath)) {
      return next();
    }

    let relTarget = null;
    let contentType = null;

    if (reqPath === "/favicon.ico") {
      relTarget = "assets/favicon/favicon.ico";
      contentType = "image/x-icon";
    } else if (ALLOWED_HTML_ROUTES.has(reqPath)) {
      relTarget = ALLOWED_HTML_ROUTES.get(reqPath);
      contentType = "text/html; charset=utf-8";
    } else if (ALLOWED_ASSET_PREFIXES.some((prefix) => reqPath.startsWith(prefix))) {
      const ext = path.extname(reqPath).toLowerCase();
      if (!ALLOWED_ASSET_MIME.has(ext)) {
        return next();
      }
      relTarget = reqPath.replace(/^\/+/, "");
      contentType = ALLOWED_ASSET_MIME.get(ext);
    } else {
      return next();
    }

    const fullPath = path.resolve(resolvedRoot, relTarget);
    if (!fullPath.startsWith(resolvedRoot + path.sep)) {
      return next();
    }

    fs.stat(fullPath, (statErr, stats) => {
      if (statErr || !stats.isFile()) {
        return next();
      }
      res.setHeader("Content-Type", contentType);
      if (reqPath === "/admin" || reqPath === "/admin.html") {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Pragma", "no-cache");
        res.setHeader("Expires", "0");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
      } else if (reqPath === "/favicon.ico") {
        res.setHeader("Cache-Control", "public, max-age=86400");
      } else if (reqPath.startsWith("/assets/favicon/")) {
        res.setHeader("Cache-Control", "public, max-age=604800");
      }
      if (req.method === "HEAD") {
        res.setHeader("Content-Length", String(stats.size));
        return res.status(200).end();
      }
      return res.sendFile(fullPath);
    });
  };
}
