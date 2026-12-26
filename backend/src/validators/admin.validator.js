import { z } from "zod";
import { ORGANIZER_ROLES } from "../config/permissions.js";
import { ALL_TEAM_STATUSES, normalizeEmail } from "../utils/registration.js";
import { YEAR_OF_STUDY_OPTIONS } from "./registration.validator.js";

export const teamStatusUpdateSchema = z.object({
  status: z.enum(ALL_TEAM_STATUSES),
  confirmed: z.boolean().optional().default(false),
  exceptionalOverride: z.boolean().optional().default(false),
  reason: z.string().trim().max(1000).optional().default("")
});

export const remarksUpdateSchema = z.object({
  remarks: z.string().trim().max(2000)
});

export const participantUpdateSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    email: z
      .string()
      .trim()
      .min(5)
      .max(254)
      .email()
      .transform((v) => normalizeEmail(v))
      .optional(),
    college: z.string().trim().min(2).max(180).optional(),
    course: z.string().trim().min(2).max(120).optional(),
    yearOfStudy: z.enum(YEAR_OF_STUDY_OPTIONS).optional()
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "At least one participant field must be provided"
  });

export const eventSettingsUpdateSchema = z
  .object({
    regOpen: z.boolean().optional(),
    minTeamSize: z.coerce.number().int().min(3).max(5).optional(),
    maxTeamSize: z.coerce.number().int().min(3).max(5).optional(),
    regDeadlineAt: z.string().datetime({ offset: true }).optional(),
    eventStartAt: z.string().datetime({ offset: true }).optional(),
    eventEndAt: z.string().datetime({ offset: true }).optional(),
    venue: z.string().trim().min(2).max(200).optional()
  })
  .refine(
    (obj) =>
      obj.minTeamSize === undefined ||
      obj.maxTeamSize === undefined ||
      obj.minTeamSize <= obj.maxTeamSize,
    { message: "minTeamSize cannot exceed maxTeamSize" }
  )
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "At least one event setting must be updated"
  });

export const trackUpdateSchema = z
  .object({
    isActive: z.boolean().optional(),
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().min(4).max(300).optional()
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "Provide at least one track property to update"
  });

export const contactStatusUpdateSchema = z
  .object({
    status: z.enum(["received", "replied", "archived"]),
    replyRecorded: z.boolean().optional().default(false),
    replyNote: z.string().trim().max(1000).optional().default("")
  });

export const inquiryReplySchema = z.object({
  subject: z
    .string()
    .trim()
    .min(3, "Subject must be at least 3 characters")
    .max(180, "Subject must be 180 characters or fewer")
    .refine((s) => !/[\r\n\0]/.test(s), "Subject cannot contain line breaks or control characters"),
  message: z
    .string()
    .trim()
    .min(5, "Reply message must be at least 5 characters")
    .max(4000, "Reply message cannot exceed 4000 characters")
    .refine((m) => !/\0/.test(m), "Message contains unsupported control characters"),
  clientRequestId: z
    .string()
    .trim()
    .min(4)
    .max(80)
    .regex(/^[a-zA-Z0-9._:-]+$/, "Invalid clientRequestId format")
    .optional()
});

export const organizerUpsertSchema = z.object({
  id: z.string().uuid("Valid Supabase Auth user UUID is required"),
  email: z
    .string()
    .trim()
    .email()
    .transform((v) => normalizeEmail(v)),
  displayName: z.string().trim().min(2).max(120),
  role: z.enum(ORGANIZER_ROLES).default("super_admin"),
  isActive: z.boolean().optional().default(true)
});

export const organizerUpdateSchema = z
  .object({
    role: z.enum(ORGANIZER_ROLES).optional(),
    isActive: z.boolean().optional(),
    displayName: z.string().trim().min(2).max(120).optional()
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "At least one organizer field must be updated"
  });

export const EMAIL_JOB_STATUSES = Object.freeze([
  "pending",
  "processing",
  "sent",
  "delivered",
  "failed",
  "dead_letter"
]);

export const EMAIL_JOB_TYPES = Object.freeze([
  "registration_confirmation",
  "shortlisting_notification",
  "approval_notification",
  "participant_pass",
  "rejection_notification",
  "cancellation_notification",
  "withdrawal_confirmation",
  "finalist_pack", "inquiry_reply"
]);

export const EMAIL_DELIVERY_MODES = Object.freeze(["mock", "resend", "gmail", "unknown"]);
export const EMAIL_DATE_PRESETS = Object.freeze(["all", "today", "7d", "30d", "custom"]);
export const EMAIL_PAGE_SIZES = Object.freeze([25, 50, 100]);

export const emailJobIdParamSchema = z.object({
  id: z.string().uuid("Valid email job UUID is required")
});

function isValidIsoCalendarDate(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const optionalTrimmed = z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().optional().default(""));

export const emailJobsQuerySchema = z
  .object({
    status: z.preprocess(
      (v) => (typeof v === "string" ? v.trim() : v),
      z.union([z.literal(""), z.enum(EMAIL_JOB_STATUSES)]).optional().default("")
    ),
    jobType: z.preprocess(
      (v) => (typeof v === "string" ? v.trim() : v),
      z.union([z.literal(""), z.enum(EMAIL_JOB_TYPES)]).optional().default("")
    ),
    deliveryMode: z.preprocess(
      (v) => (typeof v === "string" ? v.trim() : v),
      z.union([z.literal(""), z.enum(EMAIL_DELIVERY_MODES)]).optional().default("")
    ),
    datePreset: z.preprocess(
      (v) => (typeof v === "string" ? v.trim() : v),
      z.union([z.literal(""), z.enum(EMAIL_DATE_PRESETS)]).optional().default("all")
    ),
    dateFrom: optionalTrimmed,
    dateTo: optionalTrimmed,
    q: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().slice(0, 160) : v),
      z.string().max(160).optional().default("")
    ),
    page: z.coerce.number().int().min(1).max(10000).optional().default(1),
    pageSize: z.coerce
      .number()
      .int()
      .refine((n) => EMAIL_PAGE_SIZES.includes(n), "pageSize must be 25, 50, or 100")
      .optional()
      .default(25)
  })
  .refine((obj) => !obj.dateFrom || isValidIsoCalendarDate(obj.dateFrom), {
    message: "dateFrom must be a valid YYYY-MM-DD date"
  })
  .refine((obj) => !obj.dateTo || isValidIsoCalendarDate(obj.dateTo), {
    message: "dateTo must be a valid YYYY-MM-DD date"
  })
  .refine((obj) => !obj.dateFrom || !obj.dateTo || obj.dateFrom <= obj.dateTo, {
    message: "dateFrom cannot be later than dateTo"
  });
