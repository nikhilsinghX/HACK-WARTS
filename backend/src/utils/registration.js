import crypto from "node:crypto";

const REF_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export const ACTIVE_TEAM_STATUSES = Object.freeze([
  "submitted",
  "shortlisted",
  "approved",
  "checked_in"
]);

export const ALL_TEAM_STATUSES = Object.freeze([
  "submitted",
  "shortlisted",
  "approved",
  "rejected",
  "cancelled",
  "checked_in",
  "withdrawn"
]);

/**
 * Generates an unpredictable CSPRNG registration reference matching HW27-XXXXXXXX.
 */
export function generateRegistrationReference() {
  let suffix = "";
  for (let i = 0; i < 8; i++) {
    suffix += REF_ALPHABET[crypto.randomInt(0, REF_ALPHABET.length)];
  }
  return `HW27-${suffix}`;
}

/**
 * Generates an unpredictable CSPRNG personalized participant pass code matching HWP27-XXXXXXXXXX.
 */
export function generatePassCode() {
  let suffix = "";
  for (let i = 0; i < 10; i++) {
    suffix += REF_ALPHABET[crypto.randomInt(0, REF_ALPHABET.length)];
  }
  return `HWP27-${suffix}`;
}

/**
 * Normalizes emails consistently across registration, deduplication, and search.
 */
export function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

/**
 * Computes a deterministic SHA-256 fingerprint for idempotency verification.
 */
export function computeRegistrationFingerprint(normalizedInput) {
  const canonical = {
    teamName: normalizedInput.teamName.trim().toLowerCase(),
    track: normalizedInput.track.trim().toLowerCase(),
    teamSize: normalizedInput.teamSize,
    leader: {
      fullName: normalizedInput.leader.fullName.trim(),
      email: normalizeEmail(normalizedInput.leader.email),
      college: normalizedInput.leader.college.trim(),
      course: normalizedInput.leader.course.trim(),
      yearOfStudy: normalizedInput.leader.yearOfStudy.trim()
    },
    members: normalizedInput.members.map((m) => ({
      position: m.position,
      fullName: m.fullName.trim(),
      email: normalizeEmail(m.email)
    })),
    consentAccepted: Boolean(normalizedInput.consentAccepted),
    policyVersion: normalizedInput.policyVersion || "1.0"
  };

  return crypto.createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}
