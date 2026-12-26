import { z } from "zod";
import { normalizeEmail } from "../utils/registration.js";

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(5)
    .max(254)
    .email("Valid organizer email is required")
    .transform((v) => normalizeEmail(v)),
  password: z.string().min(6, "Password is required").max(200)
});

export function validateOrganizerLogin(body) {
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return {
      success: false,
      errors: parsed.error.issues.map((i) => ({
        field: i.path.join(".") || "body",
        message: i.message
      }))
    };
  }
  return { success: true, data: parsed.data };
}
