import { AppError } from "../utils/AppError.js";
import { validateContactPayload } from "../validators/contact.validator.js";
import { createContactMessage } from "../repositories/contact.repository.js";

/**
 * Validates and records a public Owl Post contact message.
 */
export async function submitContactInquiry(pool, rawBody) {
  if (!pool) {
    throw new AppError("Database service is unavailable", 503, "SERVICE_UNAVAILABLE");
  }

  const validated = validateContactPayload(rawBody);
  if (!validated.success) {
    throw new AppError(
      validated.errors[0]?.message || "Invalid contact inquiry details",
      400,
      "VALIDATION_ERROR",
      true,
      validated.errors
    );
  }

  const saved = await createContactMessage(pool, validated.data);
  return {
    id: saved.id,
    status: saved.status,
    label: "New message",
    createdAt: saved.createdAt
  };
}
