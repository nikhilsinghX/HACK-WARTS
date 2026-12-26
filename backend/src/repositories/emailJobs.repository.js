/**
 * PostgreSQL persistent email job queue repository supporting SKIP LOCKED workers,
 * exponential backoff, stale lock recovery, and Resend webhook delivery updates.
 */
export async function claimDueEmailJobs(pool, { workerId = "worker-1", batchSize = 5, workerMode = "mock" } = {}) {
  const modeFilter = workerMode==="gmail" ? "AND delivery_mode IN ('gmail','mock')" :
    workerMode === "resend"
      ? "AND delivery_mode IN ('resend', 'mock')"
      : "AND delivery_mode = 'mock'";
  const fallbackModeFilter =
    workerMode === "resend"
      ? "AND (payload->>'emailMode' = 'mock' OR (provider = 'resend' AND payload->>'emailMode' = 'resend'))"
      : "AND payload->>'emailMode' = 'mock'";

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let claimRes;
    try {
      claimRes = await client.query(
        `
          WITH candidate AS (
            SELECT id
            FROM hackwarts.email_jobs
            WHERE status IN ('pending', 'failed')
              AND next_attempt_at <= NOW()
              AND attempts < max_attempts
              ${modeFilter}
            ORDER BY next_attempt_at ASC, created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT $1
          )
          UPDATE hackwarts.email_jobs j
          SET
            status = 'processing',
            attempts = j.attempts + 1,
            locked_at = NOW(),
            locked_by = $2,
            updated_at = NOW()
          FROM candidate
          WHERE j.id = candidate.id
          RETURNING
            j.id,
            j.idempotency_key,
            j.team_id,
            j.participant_id,
            j.job_type,
            j.recipient_email,
            j.recipient_name,
            j.payload,
            j.provider,
            j.delivery_mode,
            j.attempts,
            j.max_attempts
        `,
        [batchSize, workerId]
      );
    } catch (err) {
      if (err?.code !== "42703") throw err;
      await client.query("ROLLBACK").catch(() => {});
      await client.query("BEGIN");
      claimRes = await client.query(
        `
          WITH candidate AS (
            SELECT id
            FROM hackwarts.email_jobs
            WHERE status IN ('pending', 'failed')
              AND next_attempt_at <= NOW()
              AND attempts < max_attempts
              ${fallbackModeFilter}
            ORDER BY next_attempt_at ASC, created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT $1
          )
          UPDATE hackwarts.email_jobs j
          SET
            status = 'processing',
            attempts = j.attempts + 1,
            locked_at = NOW(),
            locked_by = $2,
            updated_at = NOW()
          FROM candidate
          WHERE j.id = candidate.id
          RETURNING
            j.id,
            j.idempotency_key,
            j.team_id,
            j.participant_id,
            j.job_type,
            j.recipient_email,
            j.recipient_name,
            j.payload,
            j.provider,
            j.attempts,
            j.max_attempts
        `,
        [batchSize, workerId]
      );
    }
    await client.query("COMMIT");
    return claimRes.rows;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function deferEmailJobDeliveryModeMismatch(pool, { jobId, reason }) {
  await pool.query(
    `
      UPDATE hackwarts.email_jobs
      SET
        status = 'pending',
        attempts = GREATEST(0, attempts - 1),
        next_attempt_at = NOW() + CASE WHEN $2::text = 'Gmail daily budget reached' THEN interval '15 minutes' ELSE interval '0 seconds' END,
        last_error = $2,
        locked_at = NULL,
        locked_by = NULL,
        updated_at = NOW()
      WHERE id = $1
    `,
    [jobId, String(reason || "Live job deferred while worker EMAIL_MODE=mock").slice(0, 500)]
  );
}

export async function recoverStaleProcessingJobs(pool, { staleSeconds = 300 } = {}) {
  const res = await pool.query(
    `
      UPDATE hackwarts.email_jobs
      SET
        status = CASE WHEN attempts >= max_attempts THEN 'dead_letter' ELSE 'failed' END,
        next_attempt_at = NOW(),
        locked_at = NULL,
        locked_by = NULL,
        last_error = COALESCE(last_error, 'Recovered interrupted processing job'),
        updated_at = NOW()
      WHERE status = 'processing'
        AND locked_at < NOW() - make_interval(secs => $1)
      RETURNING id
    `,
    [staleSeconds]
  );
  return res.rows.length;
}

export async function markEmailJobSent(pool, { jobId, provider, providerMessageId }) {
  const res = await pool.query(
    `
      UPDATE hackwarts.email_jobs
      SET
        status = 'sent',
        provider = $2,
        provider_message_id = $3,
        sent_at = NOW(),
        locked_at = NULL,
        locked_by = NULL,
        last_error = NULL,
        updated_at = NOW()
      WHERE id = $1
      RETURNING id, job_type, payload
    `,
    [jobId, provider, providerMessageId]
  );

  const updated = res?.rows?.[0];
  if (updated && updated.job_type === "inquiry_reply" && updated.payload?.contactMessageId) {
    // Only mark inquiry replied after actual worker/provider processing completes (keeping manual reply_note distinct)
    await pool
      .query(
        `
          UPDATE hackwarts.contact_messages
          SET
            status = CASE WHEN status = 'archived' THEN 'archived' ELSE 'replied' END,
            replied_at = NOW(),
            replied_by = COALESCE($2, replied_by)
          WHERE id = $1
        `,
        [updated.payload.contactMessageId, updated.payload.adminId || null]
      )
      .catch(() => {});
  }
  return updated || null;
}

export async function markEmailJobFailed(pool, { jobId, attempts, maxAttempts, errorMessage, forceDeadLetter = false }) {
  const isTerminal = forceDeadLetter || attempts >= maxAttempts;
  const backoffSeconds = Math.min(3600, 15 * Math.pow(2, Math.max(0, attempts - 1)));
  await pool.query(
    `
      UPDATE hackwarts.email_jobs
      SET
        status = $2,
        next_attempt_at = CASE WHEN $2 = 'dead_letter' THEN next_attempt_at ELSE NOW() + make_interval(secs => $3) END,
        last_error = $4,
        locked_at = NULL,
        locked_by = NULL,
        updated_at = NOW()
      WHERE id = $1
    `,
    [jobId, isTerminal ? "dead_letter" : "failed", Math.round(backoffSeconds), String(errorMessage).slice(0, 500)]
  );
}

export async function findTeamStatusForEmailJob(pool, teamId) {
  if (!teamId) return null;
  const res = await pool.query(
    `SELECT status FROM hackwarts.teams WHERE id = $1 LIMIT 1`,
    [teamId]
  );
  return res.rows[0]?.status || null;
}

export async function findActivePassForEmailJob(pool, { participantId, teamId }) {
  const res = await pool.query(
    `
      SELECT
        pp.id AS pass_id,
        pp.pass_code,
        pp.status AS pass_status,
        p.full_name AS participant_name,
        t.team_name,
        t.reference_code,
        t.status AS team_status,
        tr.name AS track_name,
        es.event_name,
        es.organizer,
        es.venue,
        es.timezone,
        es.event_start_at,
        es.event_end_at
      FROM hackwarts.participant_passes pp
      JOIN hackwarts.participants p ON p.id = pp.participant_id
      JOIN hackwarts.teams t ON t.id = pp.team_id
      JOIN hackwarts.tracks tr ON tr.id = t.track_id
      CROSS JOIN (SELECT * FROM hackwarts.event_settings WHERE id = 1 LIMIT 1) es
      WHERE pp.participant_id = $1 AND pp.team_id = $2
      LIMIT 1
    `,
    [participantId, teamId]
  );
  return res.rows[0] || null;
}

export async function updateDeliveryStatusByProviderId(pool, { providerMessageId, delivered }) {
  const targetStatus = delivered ? "delivered" : "failed";
  // Monotonic progression: never downgrade an already-delivered record on duplicate or out-of-order events
  const res = await pool.query(
    `
      UPDATE hackwarts.email_jobs
      SET
        status = CASE WHEN status = 'delivered' THEN 'delivered' ELSE $2 END,
        delivered_at = CASE WHEN $2 = 'delivered' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
        updated_at = NOW()
      WHERE provider_message_id = $1
      RETURNING id, status, job_type, payload
    `,
    [providerMessageId, targetStatus]
  );
  return res.rows[0] || null;
}
