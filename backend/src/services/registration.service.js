import { AppError } from "../utils/AppError.js";
import { validateRegistrationPayload } from "../validators/registration.validator.js";
import { computeRegistrationFingerprint, generateRegistrationReference } from "../utils/registration.js";
import { executeRegistrationTransaction } from "../repositories/registration.repository.js";

/**
 * Validates and persists a team registration atomically inside PostgreSQL.
 */
export async function registerTeam(pool, rawBody, { finalist, refGenerator = generateRegistrationReference, emailMode = "mock" } = {}) {
  if (!pool) {
    throw new AppError("Database service is unavailable", 503, "SERVICE_UNAVAILABLE");
  }

  const validated = validateRegistrationPayload(rawBody);
  if (!validated.success) {
    throw new AppError(
      validated.errors[0]?.message || "Invalid registration details",
      400,
      "VALIDATION_ERROR",
      true,
      validated.errors
    );
  }

  const fingerprint = computeRegistrationFingerprint(validated.data);
  return executeRegistrationTransaction(pool, {
    finalist, normalizedInput: validated.data,
    fingerprint,
    refGenerator,
    emailMode
  });
}
