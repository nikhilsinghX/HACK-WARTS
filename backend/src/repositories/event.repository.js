/**
 * Parameterized queries for public event settings and active tracks.
 */
export async function findEventSettings(pool) {
  const result = await pool.query(`
    SELECT
      id,
      event_name,
      tagline,
      organizer,
      venue,
      reg_open,
      min_team_size,
      max_team_size,
      core_theme,
      preferred_domain,
      timezone,
      event_start_at,
      event_end_at,
      reg_deadline_at,
      consent_policy_version,
      retention_days_after_event,
      updated_at
    FROM hackwarts.event_settings
    WHERE id = 1
    LIMIT 1
  `);
  return result.rows[0] || null;
}

export async function findActiveTracks(pool) {
  const result = await pool.query(`
    SELECT
      id,
      slug,
      name,
      house,
      description,
      display_order,
      is_active
    FROM hackwarts.tracks
    WHERE is_active = true
    ORDER BY display_order ASC, name ASC
  `);
  return result.rows;
}
