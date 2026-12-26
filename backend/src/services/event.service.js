import { AppError } from "../utils/AppError.js";
import { findActiveTracks, findEventSettings } from "../repositories/event.repository.js";

/**
 * Formats public event configuration safely from the database.
 */
export async function getPublicEventDetails(pool) {
  if (!pool) {
    throw new AppError("Database service is unavailable", 503, "SERVICE_UNAVAILABLE");
  }

  const row = await findEventSettings(pool);
  if (!row) {
    throw new AppError("Event settings are not configured", 503, "SERVICE_UNAVAILABLE");
  }

  return {
    eventName: row.event_name,
    tagline: row.tagline,
    organizer: row.organizer,
    venue: row.venue,
    regOpen: Boolean(row.reg_open),
    minTeamSize: row.min_team_size,
    maxTeamSize: row.max_team_size,
    coreTheme: row.core_theme,
    preferredDomain: row.preferred_domain,
    timezone: row.timezone,
    eventStartAt: row.event_start_at,
    eventEndAt: row.event_end_at,
    regDeadlineAt: row.reg_deadline_at,
    consentPolicyVersion: row.consent_policy_version,
    retentionDaysAfterEvent: row.retention_days_after_event,
    updatedAt: row.updated_at
  };
}

/**
 * Lists active hackathon tracks in configured display order.
 */
export async function getPublicTracks(pool) {
  if (!pool) {
    throw new AppError("Database service is unavailable", 503, "SERVICE_UNAVAILABLE");
  }

  const rows = await findActiveTracks(pool);
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    house: row.house,
    description: row.description,
    displayOrder: row.display_order
  }));
}
