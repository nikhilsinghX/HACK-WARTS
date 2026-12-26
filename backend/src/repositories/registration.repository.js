import { AppError } from "../utils/AppError.js";
import { finalize } from "../services/finalists.js";
import { ACTIVE_TEAM_STATUSES, generateRegistrationReference } from "../utils/registration.js";

const MAX_REF_RETRIES = 6;

const IDEMPOTENCY_LOOKUP_SQL = `
  SELECT
    i.client_token,
    i.request_fingerprint,
    i.reference_code,
    t.team_name,
    t.team_size,
    t.status,
    t.submitted_at,
    tr.slug AS track_slug,
    tr.name AS track_name
  FROM hackwarts.registration_idempotency i
  JOIN hackwarts.teams t ON t.id = i.team_id
  JOIN hackwarts.tracks tr ON tr.id = t.track_id
  WHERE i.client_token = $1
  LIMIT 1
`;

function mapIdempotentRow(existing, fingerprint) {
  if (existing.request_fingerprint !== fingerprint) {
    throw new AppError(
      "This registration session token has already been used for a different payload",
      409,
      "IDEMPOTENCY_CONFLICT"
    );
  }
  return {
    idempotent: true,
    reference: existing.reference_code,
    status: existing.status,
    teamName: existing.team_name,
    teamSize: existing.team_size,
    track: { slug: existing.track_slug, name: existing.track_name },
    submittedAt: existing.submitted_at
  };
}

function mapUniqueViolation(err) {
  const constraint = String(err?.constraint || "");
  if (constraint.includes("active_email") || constraint.includes("team_email")) {
    return new AppError(
      "One or more participant email addresses are already registered on an active team",
      409,
      "DUPLICATE_PARTICIPANT_EMAIL"
    );
  }
  if (constraint.includes("active_name")) {
    return new AppError(
      "A team with this name is already actively registered",
      409,
      "DUPLICATE_TEAM_NAME"
    );
  }
  if (constraint.includes("client_token") || constraint.includes("idempotency")) {
    return new AppError(
      "This submission token conflicts with an existing registration",
      409,
      "IDEMPOTENCY_CONFLICT"
    );
  }
  return new AppError("Duplicate registration constraint violation", 409, "REGISTRATION_CONFLICT");
}

/**
 * Executes the complete registration transaction atomically (rolls back on any error).
 */
export async function executeRegistrationTransaction(
  pool,
  { finalist, normalizedInput, fingerprint, refGenerator = generateRegistrationReference, emailMode = "mock" }
) {
  const safeDeliveryMode = emailMode === "resend" ? "resend" : "mock";
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Serialize simultaneous submissions sharing the same clientToken at transaction level
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `reg_idem:${normalizedInput.clientToken}`
    ]);

    // 1. Idempotency check
    const idemRes = await client.query(IDEMPOTENCY_LOOKUP_SQL, [normalizedInput.clientToken]);

    if (idemRes.rows.length > 0) {
      const replay = mapIdempotentRow(idemRes.rows[0], fingerprint);
      await client.query("COMMIT");
      return replay;
    }

    // 2. Verify registration availability, deadline, and configured limits
    const settingsRes = await client.query(`
      SELECT
        reg_open,
        min_team_size,
        max_team_size,
        reg_deadline_at,
        consent_policy_version
      FROM hackwarts.event_settings
      WHERE id = 1
      LIMIT 1
    `);

    const settings = settingsRes.rows[0];
    if (!settings) {
      throw new AppError("Event configuration is not available", 503, "SERVICE_UNAVAILABLE");
    }
    if (!settings.reg_open) {
      throw new AppError("Registrations are currently closed", 403, "REGISTRATION_CLOSED");
    }
    if (settings.reg_deadline_at && new Date(settings.reg_deadline_at).getTime() < Date.now()) {
      throw new AppError("The registration deadline has passed", 403, "REGISTRATION_CLOSED");
    }
    if (
      normalizedInput.teamSize < settings.min_team_size ||
      normalizedInput.teamSize > settings.max_team_size
    ) {
      throw new AppError(
        `Team size must be between ${settings.min_team_size} and ${settings.max_team_size} members`,
        400,
        "INVALID_TEAM_SIZE"
      );
    }

    // 3. Validate active track
    const trackRes = await client.query(
      `
        SELECT id, slug, name
        FROM hackwarts.tracks
        WHERE is_active = true AND (LOWER(slug) = LOWER($1) OR LOWER(name) = LOWER($1))
        LIMIT 1
      `,
      [normalizedInput.track]
    );
    const trackRow = trackRes.rows[0];
    if (!trackRow) {
      throw new AppError("Selected hackathon track is invalid or inactive", 400, "INVALID_TRACK");
    }

    // 4. Active team name duplicate check
    const dupTeamRes = await client.query(
      `
        SELECT id
        FROM hackwarts.teams
        WHERE LOWER(team_name) = LOWER($1) AND status = ANY($2::text[])
        LIMIT 1
      `,
      [normalizedInput.teamName, ACTIVE_TEAM_STATUSES]
    );
    if (dupTeamRes.rows.length > 0) {
      throw new AppError(
        "A team with this name is already actively registered",
        409,
        "DUPLICATE_TEAM_NAME"
      );
    }

    // 5. Active participant email duplicate check (across all active teams)
    const allEmails = [
      normalizedInput.leader.email,
      ...normalizedInput.members.map((m) => m.email)
    ];
    const dupEmailRes = await client.query(
      `
        SELECT LOWER(email) AS email
        FROM hackwarts.participants
        WHERE LOWER(email) = ANY($1::text[]) AND is_active = true
        LIMIT 1
      `,
      [allEmails]
    );
    if (dupEmailRes.rows.length > 0) {
      throw new AppError(
        "One or more participant email addresses are already registered on an active team",
        409,
        "DUPLICATE_PARTICIPANT_EMAIL"
      );
    }

    // 6. Generate unique HW27-XXXXXXXX reference and insert team cleanly with collision guard
    let teamRow = null;
    for (let attempt = 0; attempt < MAX_REF_RETRIES; attempt++) {
      const candidateRef = refGenerator();
      await client.query("SAVEPOINT sp_team_insert");
      try {
        const teamInsert = await client.query(
          `
            INSERT INTO hackwarts.teams (
              reference_code,
              client_token,
              team_name,
              track_id,
              team_size,
              status
            ) VALUES ($1, $2, $3, $4, $5, 'submitted')
            RETURNING id, reference_code, team_name, team_size, status, submitted_at
          `,
          [
            candidateRef,
            normalizedInput.clientToken,
            normalizedInput.teamName,
            trackRow.id,
            normalizedInput.teamSize
          ]
        );
        await client.query("RELEASE SAVEPOINT sp_team_insert");
        teamRow = teamInsert.rows[0];
        break;
      } catch (err) {
        await client.query("ROLLBACK TO SAVEPOINT sp_team_insert");
        if (err && err.code === "23505" && String(err.constraint || "").includes("reference_code")) {
          continue;
        }
        throw err;
      }
    }

    if (!teamRow) {
      throw new AppError(
        "Could not allocate a unique registration reference; please retry",
        503,
        "REFERENCE_ALLOCATION_FAILED"
      );
    }

    // 7. Insert leader and members atomically
    const leaderRes = await client.query(
      `
        INSERT INTO hackwarts.participants (
          team_id,
          member_position,
          is_leader,
          full_name,
          email,
          college,
          course,
          year_of_study,
          is_active
        ) VALUES ($1, 1, true, $2, $3, $4, $5, $6, true)
        RETURNING id, full_name, email
      `,
      [
        teamRow.id,
        normalizedInput.leader.fullName,
        normalizedInput.leader.email,
        normalizedInput.leader.college,
        normalizedInput.leader.course,
        normalizedInput.leader.yearOfStudy
      ]
    );
    const leaderRow = leaderRes.rows[0];

    for (const member of normalizedInput.members) {
      await client.query(
        `
          INSERT INTO hackwarts.participants (
            team_id,
            member_position,
            is_leader,
            full_name,
            email,
            is_active
          ) VALUES ($1, $2, false, $3, $4, true)
        `,
        [teamRow.id, member.position, member.fullName, member.email]
      );
    }

    // 8. Record policy consent with server UTC timestamp
    const effectivePolicyVersion =
      normalizedInput.policyVersion || settings.consent_policy_version || "1.0";
    await client.query(
      `
        INSERT INTO hackwarts.consent_records (
          team_id,
          consent_type,
          policy_version,
          accepted,
          accepted_at
        ) VALUES ($1, 'registration_rules_and_privacy', $2, true, NOW())
      `,
      [teamRow.id, effectivePolicyVersion]
    );

    // 9. Record initial status history entry
    await client.query(
      `
        INSERT INTO hackwarts.registration_status_history (
          team_id,
          from_status,
          to_status,
          reason
        ) VALUES ($1, NULL, 'submitted', 'Initial public team submission')
      `,
      [teamRow.id]
    );

    // 10. Save idempotency fingerprint & reference
    await client.query(
      `
        INSERT INTO hackwarts.registration_idempotency (
          client_token,
          request_fingerprint,
          team_id,
          reference_code
        ) VALUES ($1, $2, $3, $4)
      `,
      [normalizedInput.clientToken, fingerprint, teamRow.id, teamRow.reference_code]
    );

    if (finalist) {
      await finalize(client,teamRow,leaderRow,trackRow,finalist);
    } else {
    // 11. Persist confirmation email job for the team leader with immutable server delivery_mode
    const regEmailParams = [
      `reg_confirm:${teamRow.id}`,
      teamRow.id,
      leaderRow.id,
      leaderRow.email,
      leaderRow.full_name,
      JSON.stringify({
        referenceCode: teamRow.reference_code,
        teamName: teamRow.team_name,
        trackName: trackRow.name,
        teamSize: teamRow.team_size,
        emailMode: safeDeliveryMode
      })
    ];
    await client.query("SAVEPOINT sp_reg_email_job");
    try {
      await client.query(
        `
          INSERT INTO hackwarts.email_jobs (
            idempotency_key,
            team_id,
            participant_id,
            job_type,
            recipient_email,
            recipient_name,
            payload,
            status,
            provider,
            delivery_mode
          ) VALUES ($1, $2, $3, 'registration_confirmation', $4, $5, $6::jsonb, 'pending', '${safeDeliveryMode}', '${safeDeliveryMode}')
          ON CONFLICT (idempotency_key) DO NOTHING
        `,
        regEmailParams
      );
      await client.query("RELEASE SAVEPOINT sp_reg_email_job");
    } catch (emailErr) {
      await client.query("ROLLBACK TO SAVEPOINT sp_reg_email_job");
      if (emailErr && emailErr.code === "42703") {
        await client.query(
          `
            INSERT INTO hackwarts.email_jobs (
              idempotency_key,
              team_id,
              participant_id,
              job_type,
              recipient_email,
              recipient_name,
              payload,
              status,
              provider
            ) VALUES ($1, $2, $3, 'registration_confirmation', $4, $5, $6::jsonb, 'pending', '${safeDeliveryMode}')
            ON CONFLICT (idempotency_key) DO NOTHING
          `,
          regEmailParams
        );
      } else {
        throw emailErr;
      }
    }

    }
    await client.query("COMMIT");

    return {
      idempotent: false,
      reference: teamRow.reference_code,
      status: teamRow.status,
      teamName: teamRow.team_name,
      teamSize: teamRow.team_size,
      track: { slug: trackRow.slug, name: trackRow.name },
      submittedAt: teamRow.submitted_at
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err instanceof AppError) {
      throw err;
    }
    if (err && err.code === "23505") {
      const constraint = String(err.constraint || "");
      if (constraint.includes("client_token") || constraint.includes("idempotency")) {
        const postRaceRes = await pool
          .query(IDEMPOTENCY_LOOKUP_SQL, [normalizedInput.clientToken])
          .catch(() => ({ rows: [] }));
        if (postRaceRes.rows && postRaceRes.rows.length > 0) {
          return mapIdempotentRow(postRaceRes.rows[0], fingerprint);
        }
      }
      throw mapUniqueViolation(err);
    }
    throw err;
  } finally {
    client.release();
  }
}
