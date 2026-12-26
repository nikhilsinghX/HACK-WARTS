import { AppError } from "../utils/AppError.js";
import { generatePassCode } from "../utils/registration.js";
import { validateStatusTransition } from "../utils/transitions.js";
import { recordAuditLog } from "./audit.repository.js";

const ALLOWED_TEAM_SORT_COLS = Object.freeze({
  submitted_at: "t.submitted_at",
  team_name: "t.team_name",
  status: "t.status",
  team_size: "t.team_size"
});

export async function getDashboardStats(pool) {
  const [countsRes, tracksRes, recentRes, emailRes] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*)::int AS total_teams,
        COALESCE((SELECT COUNT(*)::int FROM hackwarts.participants), 0) AS total_participants,
        COUNT(*) FILTER (WHERE status = 'submitted')::int AS submitted,
        COUNT(*) FILTER (WHERE status = 'shortlisted')::int AS shortlisted,
        COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
        COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected,
        COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
        COUNT(*) FILTER (WHERE status = 'withdrawn')::int AS withdrawn,
        COUNT(*) FILTER (WHERE status = 'checked_in')::int AS checked_in
      FROM hackwarts.teams
    `),
    pool.query(`
      SELECT
        tr.slug,
        tr.name,
        COUNT(t.id)::int AS team_count,
        COALESCE(SUM(t.team_size), 0)::int AS participant_count
      FROM hackwarts.tracks tr
      LEFT JOIN hackwarts.teams t ON t.track_id = tr.id
      GROUP BY tr.id, tr.slug, tr.name, tr.display_order
      ORDER BY tr.display_order ASC
    `),
    pool.query(`
      SELECT
        t.id,
        t.reference_code,
        t.team_name,
        t.team_size,
        t.status,
        t.submitted_at,
        tr.name AS track_name
      FROM hackwarts.teams t
      JOIN hackwarts.tracks tr ON tr.id = t.track_id
      ORDER BY t.submitted_at DESC
      LIMIT 10
    `),
    pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
        COUNT(*) FILTER (WHERE status = 'processing')::int AS processing,
        COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
        COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
        COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter
      FROM hackwarts.email_jobs
    `)
  ]);

  return {
    counts: countsRes.rows[0] || {
      total_teams: 0,
      total_participants: 0,
      submitted: 0,
      shortlisted: 0,
      approved: 0,
      rejected: 0,
      cancelled: 0,
      withdrawn: 0,
      checked_in: 0
    },
    trackWise: tracksRes.rows || [],
    recentRegistrations: recentRes.rows || [],
    emailJobStats: emailRes.rows[0] || {
      total: 0,
      pending: 0,
      processing: 0,
      sent: 0,
      delivered: 0,
      failed: 0,
      dead_letter: 0
    }
  };
}

export async function queryTeamsList(pool, { q, status, track, sort = "submitted_at", dir = "desc", page = 1, limit = 25 }) {
  const sortCol = ALLOWED_TEAM_SORT_COLS[sort] || ALLOWED_TEAM_SORT_COLS.submitted_at;
  const sortDir = String(dir).toLowerCase() === "asc" ? "ASC" : "DESC";
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
  const safePage = Math.max(1, Number(page) || 1);
  const offset = (safePage - 1) * safeLimit;

  const whereClauses = [];
  const params = [];

  if (status) {
    params.push(status);
    whereClauses.push(`t.status = $${params.length}`);
  }
  if (track) {
    params.push(track.toLowerCase());
    whereClauses.push(`LOWER(tr.slug) = $${params.length}`);
  }
  if (q && q.trim()) {
    params.push(`%${q.trim()}%`);
    const pIdx = `$${params.length}`;
    whereClauses.push(`(
      t.reference_code ILIKE ${pIdx}
      OR t.team_name ILIKE ${pIdx}
      OR EXISTS (
        SELECT 1 FROM hackwarts.participants p
        WHERE p.team_id = t.id AND (p.full_name ILIKE ${pIdx} OR p.email ILIKE ${pIdx})
      )
    )`);
  }

  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(" AND ")}` : "";

  const countRes = await pool.query(
    `SELECT COUNT(*)::int AS total FROM hackwarts.teams t JOIN hackwarts.tracks tr ON tr.id = t.track_id ${whereSql}`,
    params
  );

  const listParams = [...params, safeLimit, offset];
  const rowsRes = await pool.query(
    `
      SELECT
        t.id,
        t.reference_code,
        t.team_name,
        t.team_size,
        t.status,
        t.review_remarks,
        t.submitted_at,
        t.updated_at,
        tr.slug AS track_slug,
        tr.name AS track_name,
        l.full_name AS leader_name,
        l.email AS leader_email,
        l.college AS leader_college
      FROM hackwarts.teams t
      JOIN hackwarts.tracks tr ON tr.id = t.track_id
      LEFT JOIN hackwarts.participants l ON l.team_id = t.id AND l.is_leader = true
      ${whereSql}
      ORDER BY ${sortCol} ${sortDir}, t.id ASC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
    `,
    listParams
  );

  return {
    items: rowsRes.rows,
    total: countRes.rows[0]?.total || 0,
    page: safePage,
    limit: safeLimit
  };
}

export async function getTeamDetailById(pool, teamId) {
  const teamRes = await pool.query(
    `
      SELECT
        t.id,
        t.reference_code,
        t.team_name,
        t.team_size,
        t.status,
        t.review_remarks,
        t.submitted_at,
        t.updated_at,
        tr.id AS track_id,
        tr.slug AS track_slug,
        tr.name AS track_name
      FROM hackwarts.teams t
      JOIN hackwarts.tracks tr ON tr.id = t.track_id
      WHERE t.id = $1
      LIMIT 1
    `,
    [teamId]
  );

  const team = teamRes.rows[0];
  if (!team) return null;

  const [participantsRes, consentRes, historyRes, passesRes, emailRes] = await Promise.all([
    pool.query(
      `SELECT id, member_position, is_leader, full_name, email, college, course, year_of_study, is_active, created_at
       FROM hackwarts.participants WHERE team_id = $1 ORDER BY member_position ASC`,
      [teamId]
    ),
    pool.query(
      `SELECT id, consent_type, policy_version, accepted, accepted_at
       FROM hackwarts.consent_records WHERE team_id = $1 ORDER BY accepted_at DESC`,
      [teamId]
    ),
    pool.query(
      `SELECT h.id, h.from_status, h.to_status, h.reason, h.created_at, a.display_name AS actor_name, a.role AS actor_role
       FROM hackwarts.registration_status_history h
       LEFT JOIN hackwarts.admin_profiles a ON a.id = h.changed_by_admin_id
       WHERE h.team_id = $1 ORDER BY h.created_at DESC`,
      [teamId]
    ),
    pool.query(
      `SELECT pp.id, pp.pass_code, pp.participant_id, pp.status, pp.issued_at, pp.invalidated_at, pp.invalidation_reason, p.full_name, p.email
       FROM hackwarts.participant_passes pp
       JOIN hackwarts.participants p ON p.id = pp.participant_id
       WHERE pp.team_id = $1 ORDER BY p.member_position ASC`,
      [teamId]
    ),
    pool.query(
      `SELECT id, idempotency_key, job_type, recipient_email, status, attempts, max_attempts, provider, provider_message_id, last_error, sent_at, delivered_at, created_at
       FROM hackwarts.email_jobs WHERE team_id = $1 ORDER BY created_at DESC`,
      [teamId]
    )
  ]);

  return {
    ...team,
    participants: participantsRes.rows,
    consents: consentRes.rows,
    statusHistory: historyRes.rows,
    passes: passesRes.rows,
    emailJobs: emailRes.rows
  };
}

export async function updateTeamRemarksRecord(pool, { teamId, remarks, adminId, requestId }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const res = await client.query(
      `UPDATE hackwarts.teams SET review_remarks = $2, updated_at = NOW() WHERE id = $1 RETURNING id, reference_code, review_remarks, updated_at`,
      [teamId, remarks || null]
    );
    if (!res.rows[0]) {
      throw new AppError("Registration team not found", 404, "NOT_FOUND");
    }

    await recordAuditLog(client, {
      actorAdminId: adminId,
      action: "team.remarks_updated",
      targetType: "team",
      targetId: teamId,
      summary: { referenceCode: res.rows[0].reference_code },
      requestId
    });
    await client.query("COMMIT");
    return res.rows[0];
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function transitionTeamStatusTransaction(
  pool,
  { teamId, toStatus, confirmed, exceptionalOverride, reason, admin, requestId, passCodeGen = generatePassCode, finalist, emailMode = "mock" }
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const teamRes = await client.query(
      `
        SELECT t.id, t.reference_code, t.team_name, t.team_size, t.status, tr.name AS track_name
        FROM hackwarts.teams t
        JOIN hackwarts.tracks tr ON tr.id = t.track_id
        WHERE t.id = $1
        FOR UPDATE OF t
      `,
      [teamId]
    );
    const team = teamRes.rows[0];
    if (!team) {
      throw new AppError("Registration team not found", 404, "NOT_FOUND");
    }

    const check = validateStatusTransition({
      fromStatus: team.status,
      toStatus,
      role: admin.role,
      confirmed,
      exceptionalOverride,
      reason
    });
    if (!check.ok) {
      const codeNum = check.code === "CONFIRMATION_REQUIRED" ? 400 : 409;
      throw new AppError(check.message, codeNum, check.code);
    }

    await client.query(
      `UPDATE hackwarts.teams SET status = $2, updated_at = NOW() WHERE id = $1`,
      [teamId, toStatus]
    );

    await client.query(
      `
        INSERT INTO hackwarts.registration_status_history (
          team_id,
          from_status,
          to_status,
          changed_by_admin_id,
          reason
        ) VALUES ($1, $2, $3, $4, $5)
      `,
      [teamId, team.status, toStatus, admin.id, reason || null]
    );

    const partsRes = await client.query(
      `SELECT id, member_position, is_leader, full_name, email FROM hackwarts.participants WHERE team_id = $1 ORDER BY member_position ASC`,
      [teamId]
    );
    const participants = partsRes.rows;
    const leader = participants.find((p) => p.is_leader) || participants[0];
    const basePayload = {
      referenceCode: team.reference_code,
      teamName: team.team_name,
      trackName: team.track_name,
      teamSize: team.team_size
    };

    const jobsToQueue = [];

    if (toStatus === "shortlisted" && leader) {
      jobsToQueue.push({
        key: `shortlisted:${team.id}`,
        jobType: "shortlisting_notification",
        participantId: leader.id,
        email: leader.email,
        name: leader.full_name,
        payload: basePayload
      });
    } else if (toStatus === "approved") {
      if (leader) {
        jobsToQueue.push({
          key: `approved:${team.id}`,
          jobType: "approval_notification",
          participantId: leader.id,
          email: leader.email,
          name: leader.full_name,
          payload: basePayload
        });
      }
      for (const participant of participants) {
        let passRow = null;
        for (let attempt = 0; attempt < 5; attempt++) {
          await client.query("SAVEPOINT sp_pass_upsert");
          try {
            const passRes = await client.query(
              `
                INSERT INTO hackwarts.participant_passes (pass_code, team_id, participant_id, status)
                VALUES ($1, $2, $3, 'active')
                ON CONFLICT (participant_id) DO UPDATE SET
                  status = 'active',
                  invalidated_at = NULL,
                  invalidation_reason = NULL,
                  updated_at = NOW()
                RETURNING id, pass_code
              `,
              [passCodeGen(), team.id, participant.id]
            );
            await client.query("RELEASE SAVEPOINT sp_pass_upsert");
            passRow = passRes.rows[0];
            break;
          } catch (passErr) {
            await client.query("ROLLBACK TO SAVEPOINT sp_pass_upsert");
            if (passErr && passErr.code === "23505" && String(passErr.constraint || "").includes("pass_code")) {
              continue;
            }
            throw passErr;
          }
        }
        if (!passRow) {
          throw new AppError("Could not allocate unique participant pass code", 503, "PASS_ALLOCATION_FAILED");
        }
        jobsToQueue.push({
          key: `pass:${participant.id}:${passRow.id}`,
          jobType: "participant_pass",
          participantId: participant.id,
          email: participant.email,
          name: participant.full_name,
          payload: { ...basePayload, passCode: passRow.pass_code }
        });
      }
    } else if (toStatus === "rejected" || toStatus === "cancelled" || toStatus === "withdrawn") {
      await client.query(
        `
          UPDATE hackwarts.participant_passes
          SET status = 'invalidated', invalidated_at = NOW(), invalidation_reason = $2, updated_at = NOW()
          WHERE team_id = $1 AND status = 'active'
        `,
        [teamId, reason || `Team marked as ${toStatus}`]
      );
      await client.query(
        `
          UPDATE hackwarts.email_jobs
          SET status = 'dead_letter',
              last_error = $2,
              updated_at = NOW()
          WHERE team_id = $1
            AND job_type IN ('shortlisting_notification', 'approval_notification', 'participant_pass', 'finalist_pack')
            AND status IN ('pending', 'failed')
        `,
        [teamId, `Superseded: team marked as ${toStatus}`]
      );
      if (leader) {
        const jobType =
          toStatus === "rejected"
            ? "rejection_notification"
            : toStatus === "cancelled"
              ? "cancellation_notification"
              : "withdrawal_confirmation";
        jobsToQueue.push({
          key: `${toStatus}:${team.id}`,
          jobType,
          participantId: leader.id,
          email: leader.email,
          name: leader.full_name,
          payload: basePayload
        });
      }
    }

    const safeDeliveryMode = emailMode === "resend" ? "resend" : "mock";
    if (finalist) jobsToQueue.length = 0;
    for (const job of jobsToQueue) {
      const payloadWithMode = {
        ...(job.payload || {}),
        emailMode: safeDeliveryMode,
      };
      const params = [
        job.key,
        team.id,
        job.participantId,
        job.jobType,
        job.email,
        job.name,
        JSON.stringify(payloadWithMode),
      ];
      await client.query("SAVEPOINT sp_admin_email_job");
      try {
        await client.query(
          `
            INSERT INTO hackwarts.email_jobs (
              idempotency_key, team_id, participant_id, job_type, recipient_email, recipient_name, payload, status, provider, delivery_mode
            ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'pending', '${safeDeliveryMode}', '${safeDeliveryMode}')
            ON CONFLICT (idempotency_key) DO NOTHING
          `,
          params
        );
        await client.query("RELEASE SAVEPOINT sp_admin_email_job");
      } catch (err) {
        await client.query("ROLLBACK TO SAVEPOINT sp_admin_email_job");
        await client.query("RELEASE SAVEPOINT sp_admin_email_job");
        if (err?.code === "42703") {
          await client.query(
            `
              INSERT INTO hackwarts.email_jobs (
                idempotency_key, team_id, participant_id, job_type, recipient_email, recipient_name, payload, status, provider
              ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'pending', '${safeDeliveryMode}')
              ON CONFLICT (idempotency_key) DO NOTHING
            `,
            params
          );
        } else {
          throw err;
        }
      }
    }

    await recordAuditLog(client, {
      actorAdminId: admin.id,
      action: "team.status_changed",
      targetType: "team",
      targetId: team.id,
      summary: {
        referenceCode: team.reference_code,
        fromStatus: team.status,
        toStatus,
        queuedJobs: jobsToQueue.length
      },
      requestId
    });

    await client.query("COMMIT");
    return {
      id: team.id,
      referenceCode: team.reference_code,
      fromStatus: team.status,
      toStatus,
      queuedJobsCount: jobsToQueue.length
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function updateParticipantRecord(pool, { participantId, patch, adminId, requestId }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const sets = [];
    const params = [participantId];

    if (patch.fullName !== undefined) {
      params.push(patch.fullName);
      sets.push(`full_name = $${params.length}`);
    }
    if (patch.email !== undefined) {
      params.push(patch.email);
      sets.push(`email = $${params.length}`);
    }
    if (patch.college !== undefined) {
      params.push(patch.college);
      sets.push(`college = $${params.length}`);
    }
    if (patch.course !== undefined) {
      params.push(patch.course);
      sets.push(`course = $${params.length}`);
    }
    if (patch.yearOfStudy !== undefined) {
      params.push(patch.yearOfStudy);
      sets.push(`year_of_study = $${params.length}`);
    }
    sets.push("updated_at = NOW()");

    const res = await client.query(
      `UPDATE hackwarts.participants SET ${sets.join(", ")} WHERE id = $1 RETURNING id, team_id, member_position, is_leader, full_name, email, college, course, year_of_study`,
      params
    );
    if (!res.rows[0]) {
      throw new AppError("Participant record not found", 404, "NOT_FOUND");
    }

    await recordAuditLog(client, {
      actorAdminId: adminId,
      action: "participant.updated",
      targetType: "participant",
      targetId: participantId,
      summary: { fields: Object.keys(patch) },
      requestId
    });
    await client.query("COMMIT");
    return res.rows[0];
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err && err.code === "23505") {
      throw new AppError(
        "Email address is already assigned to another active participant",
        409,
        "DUPLICATE_PARTICIPANT_EMAIL"
      );
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function queryExportRows(pool, { kind, status, track }) {
  const where = [];
  const params = [];
  if (status) {
    params.push(status);
    where.push(`t.status = $${params.length}`);
  }
  if (track) {
    params.push(track.toLowerCase());
    where.push(`LOWER(tr.slug) = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  if (kind === "teams") {
    const res = await pool.query(
      `
        SELECT
          t.reference_code, t.team_name, tr.name AS track_name, t.team_size, t.status,
          l.full_name AS leader_name, l.email AS leader_email, l.college AS leader_college,
          l.course AS leader_course, l.year_of_study AS leader_year, t.submitted_at
        FROM hackwarts.teams t
        JOIN hackwarts.tracks tr ON tr.id = t.track_id
        LEFT JOIN hackwarts.participants l ON l.team_id = t.id AND l.is_leader = true
        ${whereSql}
        ORDER BY t.submitted_at DESC
      `,
      params
    );
    return res.rows;
  }

  const res = await pool.query(
    `
      SELECT
        t.reference_code, t.team_name, tr.name AS track_name, t.status AS team_status,
        p.member_position, p.is_leader, p.full_name, p.email, p.college, p.course, p.year_of_study,
        pp.pass_code, pp.status AS pass_status
      FROM hackwarts.participants p
      JOIN hackwarts.teams t ON t.id = p.team_id
      JOIN hackwarts.tracks tr ON tr.id = t.track_id
      LEFT JOIN hackwarts.participant_passes pp ON pp.participant_id = p.id
      ${whereSql}
      ORDER BY t.submitted_at DESC, p.member_position ASC
    `,
    params
  );
  return res.rows;
}
