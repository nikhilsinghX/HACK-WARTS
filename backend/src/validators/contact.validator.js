import { z } from "zod";
import { normalizeEmail } from "../utils/registration.js";

export const CONTACT_TOPICS = Object.freeze([
  "Sponsorship Inquiry",
  "Participant Question",
  "Mentor / Judge Interest",
  "General Inquiry"
]);

const contactSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  email: z
    .string()
    .trim()
    .min(5)
    .max(254)
    .email("Please provide a valid email address")
    .transform((v) => normalizeEmail(v)),
  topic: z.enum(CONTACT_TOPICS, {
    error: "Please select a valid inquiry topic"
  }),
  message: z.string().trim().min(5, "Message must be at least 5 characters").max(4000)
});

export function validateContactPayload(body) {
  const parsed = contactSchema.safeParse(body);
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
