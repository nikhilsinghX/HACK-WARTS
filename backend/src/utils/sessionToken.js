import crypto from "node:crypto";

export function hashSessionToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken), "utf8").digest("hex");
}

function signHmac(payload, secret) {
  return crypto.createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
}

/**
 * Generates an unguessable session token + signed HTTP cookie value (payload.signature).
 */
export function createSignedSession(secret) {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(rawToken);
  const sig = signHmac(rawToken, secret);
  return {
    rawToken,
    tokenHash,
    cookieValue: `${rawToken}.${sig}`
  };
}

/**
 * Verifies signed session cookie value in constant time and returns the SHA-256 token hash.
 */
export function verifySignedSessionCookie(cookieValue, secret) {
  if (!cookieValue || typeof cookieValue !== "string" || !secret) return null;
  const dotIdx = cookieValue.lastIndexOf(".");
  if (dotIdx <= 0) return null;

  const rawToken = cookieValue.slice(0, dotIdx);
  const providedSig = cookieValue.slice(dotIdx + 1);
  if (!rawToken || !providedSig) return null;

  const expectedSig = signHmac(rawToken, secret);
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  return hashSessionToken(rawToken);
}

/**
 * Generates a fresh CSRF double-submit token and verifies matches safely.
 */
export function generateCsrfToken() {
  return crypto.randomBytes(24).toString("base64url");
}

export function safeEqualStrings(a, b) {
  if (!a || !b || typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}
