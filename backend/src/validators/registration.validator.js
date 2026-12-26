import { z } from "zod";
import { normalizeEmail } from "../utils/registration.js";

export const YEAR_OF_STUDY_OPTIONS = Object.freeze([
  "1st Year",
  "2nd Year",
  "3rd Year",
  "4th Year",
  "Postgraduate"
]);

const emailSchema = z
  .string()
  .trim()
  .min(5, "Email must be at least 5 characters")
  .max(254, "Email is too long")
  .email("Please provide a valid email address")
  .transform((v) => normalizeEmail(v));

const rawRegistrationSchema = z.object({
  name: z.string().trim().min(2, "Leader full name is required").max(120),
  email: emailSchema,
  college: z.string().trim().min(2, "College / Institution is required").max(180),
  course: z.string().trim().min(2, "Course / Branch is required").max(120),
  year: z.enum(YEAR_OF_STUDY_OPTIONS, {
    error: "Select a valid year of study"
  }),
  track: z.string().trim().min(1, "Track selection is required").max(80),
  team: z.string().trim().min(2, "Team name must be at least 2 characters").max(100),
  size: z.coerce
    .number()
    .int("Team size must be a whole number")
    .min(3, "Team size must be between 3 and 5 members")
    .max(5, "Team size must be between 3 and 5 members"),
  consent: z.preprocess(
    (v) => v === true || v === "true" || v === "on" || v === "1",
    z.literal(true, { error: "Consent to Rules and Privacy Notice is required" })
  ),
  policyVersion: z.string().trim().min(1).max(32).optional(),
  clientToken: z
    .string()
    .trim()
    .min(8, "clientToken must be at least 8 characters")
    .max(128, "clientToken must not exceed 128 characters"),
  m2n: z.string().optional(),
  m2e: z.string().optional(),
  m3n: z.string().optional(),
  m3e: z.string().optional(),
  m4n: z.string().optional(),
  m4e: z.string().optional(),
  m5n: z.string().optional(),
  m5e: z.string().optional()
});

/**
 * Validates and normalizes the frontend registration payload into leader + team members.
 */
export function validateRegistrationPayload(body) {
  const parsed = rawRegistrationSchema.safeParse(body);
  if (!parsed.success) {
    return {
      success: false,
      errors: parsed.error.issues.map((i) => ({
        field: i.path.join(".") || "body",
        message: i.message
      }))
    };
  }

  const d = parsed.data;
  const members = [];
  const validationErrors = [];

  for (let pos = 2; pos <= d.size; pos++) {
    const rawName = (d[`m${pos}n`] || "").trim();
    const rawEmail = (d[`m${pos}e`] || "").trim();

    if (rawName.length < 2 || rawName.length > 120) {
      validationErrors.push({
        field: `m${pos}n`,
        message: `Member ${pos} full name must be between 2 and 120 characters`
      });
    }
    const emailParsed = emailSchema.safeParse(rawEmail);
    if (!emailParsed.success) {
      validationErrors.push({
        field: `m${pos}e`,
        message: `Member ${pos} must have a valid email address`
      });
    } else if (rawName.length >= 2 && rawName.length <= 120) {
      members.push({
        position: pos,
        fullName: rawName,
        email: emailParsed.data
      });
    }
  }

  // Ensure no orphan fields supplied above selected team size
  for (let extra = d.size + 1; extra <= 5; extra++) {
    if ((d[`m${extra}n`] || "").trim() || (d[`m${extra}e`] || "").trim()) {
      validationErrors.push({
        field: `m${extra}n`,
        message: `Member ${extra} fields cannot be populated when team size is ${d.size}`
      });
    }
  }

  if (validationErrors.length > 0) {
    return { success: false, errors: validationErrors };
  }

  // Duplicate emails inside the same team
  const seenEmails = new Set([d.email]);
  for (const m of members) {
    if (seenEmails.has(m.email)) {
      return {
        success: false,
        errors: [
          {
            field: `m${m.position}e`,
            message: "Duplicate participant email within the same team is not allowed"
          }
        ]
      };
    }
    seenEmails.add(m.email);
  }

  return {
    success: true,
    data: {
      teamName: d.team,
      track: d.track,
      teamSize: d.size,
      clientToken: d.clientToken,
      consentAccepted: true,
      policyVersion: d.policyVersion || "1.0",
      leader: {
        position: 1,
        fullName: d.name,
        email: d.email,
        college: d.college,
        course: d.course,
        yearOfStudy: d.year
      },
      members
    }
  };
}
