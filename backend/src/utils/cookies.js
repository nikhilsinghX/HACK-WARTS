/**
 * Parses HTTP Cookie headers safely into a key-value map.
 */
export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== "string") return out;

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIdx = pair.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    const val = pair.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Formats an HTTP Set-Cookie header string with strict attributes.
 */
export function serializeCookie(
  name,
  value,
  {
    httpOnly = true,
    sameSite = "Lax",
    path = "/",
    maxAge = undefined,
    secure = false
  } = {}
) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (httpOnly) parts.push("HttpOnly");
  if (secure) parts.push("Secure");
  if (typeof maxAge === "number") {
    const safeMaxAge = Math.max(0, Math.floor(maxAge));
    parts.push(`Max-Age=${safeMaxAge}`);
    if (safeMaxAge === 0) {
      parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
    }
  }
  return parts.join("; ");
}
