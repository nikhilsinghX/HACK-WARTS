import crypto from "node:crypto";
import { buildCsvDocument } from "../utils/csv.js";
import { AppError } from "../utils/AppError.js";
import { generateParticipantPassPdf } from "./pdf.service.js";
import { renderEmailTemplate } from "./email.service.js";
import { recordAuditLog } from "../repositories/audit.repository.js";
import { findActivePassForEmailJob } from "../repositories/emailJobs.repository.js";
import {
  getDashboardStats,
  getTeamDetailById,
  queryExportRows,
  queryTeamsList,
  transitionTeamStatusTransaction,
  updateParticipantRecord,
  updateTeamRemarksRecord
} from "../repositories/admin.repository.js";
import {
  contactStatusUpdateSchema,
  emailJobIdParamSchema,
  emailJobsQuerySchema,
  eventSettingsUpdateSchema,
  inquiryReplySchema,
  organizerUpdateSchema,
  organizerUpsertSchema,
  participantUpdateSchema,
  remarksUpdateSchema,
  teamStatusUpdateSchema,
  trackUpdateSchema
} from "../validators/admin.validator.js";

const CONTACT_FRIENDLY_LABELS = Object.freeze({
  received: "New message",
  replied: "Replied",
  archived: "Archived"
});

function assertPool(pool) {
  if (!pool) throw new AppError("Database service is unavailable", 503, "SERVICE_UNAVAILABLE");
}

export async function fetchDashboardOverview(pool) {
  assertPool(pool);
  return getDashboardStats(pool);
}

export async function listRegistrations(pool, query) {
  assertPool(pool);
  return queryTeamsList(pool, query);
}

export async function getRegistrationDetail(pool, teamId) {
  assertPool(pool);
  const detail = await getTeamDetailById(pool, teamId);
  if (!detail) throw new AppError("Registration team not found", 404, "NOT_FOUND");
  return detail;
}

export async function saveTeamRemarks(pool, { teamId, body, admin, requestId }) {
  assertPool(pool);
  const parsed = remarksUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues[0]?.message || "Invalid remarks", 400, "VALIDATION_ERROR");
  }
  return updateTeamRemarksRecord(pool, {
    teamId,
    remarks: parsed.data.remarks,
    adminId: admin.id,
    requestId
  });
}

export async function changeTeamStatus(pool, { teamId, body, admin, requestId, passCodeGen, config = null }) {
  assertPool(pool);
  const parsed = teamStatusUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues[0]?.message || "Invalid status request", 400, "VALIDATION_ERROR");
  }
  const emailMode = config?.emailMode || "mock";
  if (config?.finalist && !["cancelled","withdrawn"].includes(parsed.data.status))
    throw new AppError("Finalists are approved automatically. Use individual entry scanning.",409,"FINALIST_WORKFLOW");
  return transitionTeamStatusTransaction(pool, {
    teamId,
    toStatus: parsed.data.status,
    confirmed: parsed.data.confirmed,
    exceptionalOverride: parsed.data.exceptionalOverride,
    reason: parsed.data.reason,
    admin,
    requestId,
    passCodeGen, finalist: config?.finalist,
    emailMode
  });
}

export async function editParticipant(pool, { participantId, body, admin, requestId }) {
  assertPool(pool);
  const parsed = participantUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues[0]?.message || "Invalid participant data", 400, "VALIDATION_ERROR");
  }
  return updateParticipantRecord(pool, {
    participantId,
    patch: parsed.data,
    adminId: admin.id,
    requestId
  });
}

export async function generateCsvExport(pool, { kind, status, track, admin, requestId }) {
  assertPool(pool);
  const rows = await queryExportRows(pool, { kind, status, track });

  await recordAuditLog(pool, {
    actorAdminId: admin.id,
    action: kind === "teams" ? "export.teams_csv" : "export.participants_csv",
    targetType: "export",
    targetId: kind,
    summary: { status: status || null, track: track || null, rowCount: rows.length },
    requestId
  }).catch(() => {});

  if (kind === "teams") {
    const headers = [
      "Reference Code",
      "Team Name",
      "Track",
      "Team Size",
      "Status",
      "Leader Name",
      "Leader Email",
      "College",
      "Course",
      "Year",
      "Submitted At"
    ];
    return buildCsvDocument(
      headers,
      rows.map((r) => [
        r.reference_code,
        r.team_name,
        r.track_name,
        r.team_size,
        r.status,
        r.leader_name,
        r.leader_email,
        r.leader_college,
        r.leader_course,
        r.leader_year,
        r.submitted_at
      ])
    );
  }

  const headers = [
    "Reference Code",
    "Team Name",
    "Track",
    "Team Status",
    "Position",
    "Is Leader",
    "Full Name",
    "Email",
    "College",
    "Course",
    "Year",
    "Pass Code",
    "Pass Status"
  ];
  return buildCsvDocument(
    headers,
    rows.map((r) => [
      r.reference_code,
      r.team_name,
      r.track_name,
      r.team_status,
      r.member_position,
      r.is_leader ? "Yes" : "No",
      r.full_name,
      r.email,
      r.college,
      r.course,
      r.year_of_study,
      r.pass_code || "",
      r.pass_status || ""
    ])
  );
}

export async function getAdminSettingsAndTracks(pool) {
  assertPool(pool);
  const [sRes, tRes] = await Promise.all([
    pool.query("SELECT * FROM hackwarts.event_settings WHERE id = 1 LIMIT 1"),
    pool.query("SELECT * FROM hackwarts.tracks ORDER BY display_order ASC")
  ]);
  return {
    settings: sRes.rows[0] || null,
    tracks: tRes.rows || []
  };
}

export async function updateAdminEventSettings(pool, { body, admin, requestId }) {
  assertPool(pool);
  const parsed = eventSettingsUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues[0]?.message || "Invalid event settings", 400, "VALIDATION_ERROR");
  }
  const d = parsed.data;
  const sets = [];
  const params = [];

  if (d.regOpen !== undefined) { params.push(d.regOpen); sets.push(`reg_open = $${params.length}`); }
  if (d.minTeamSize !== undefined) { params.push(d.minTeamSize); sets.push(`min_team_size = $${params.length}`); }
  if (d.maxTeamSize !== undefined) { params.push(d.maxTeamSize); sets.push(`max_team_size = $${params.length}`); }
  if (d.regDeadlineAt !== undefined) { params.push(d.regDeadlineAt); sets.push(`reg_deadline_at = $${params.length}`); }
  if (d.eventStartAt !== undefined) { params.push(d.eventStartAt); sets.push(`event_start_at = $${params.length}`); }
  if (d.eventEndAt !== undefined) { params.push(d.eventEndAt); sets.push(`event_end_at = $${params.length}`); }
  if (d.venue !== undefined) { params.push(d.venue); sets.push(`venue = $${params.length}`); }
  sets.push("updated_at = NOW()");

  const res = await pool.query(
    `UPDATE hackwarts.event_settings SET ${sets.join(", ")} WHERE id = 1 RETURNING *`,
    params
  );

  await recordAuditLog(pool, {
    actorAdminId: admin.id,
    action: "event_settings.updated",
    targetType: "event_settings",
    targetId: "1",
    summary: { updatedKeys: Object.keys(d) },
    requestId
  }).catch(() => {});

  return res.rows[0];
}

export async function updateAdminTrack(pool, { trackId, body, admin, requestId }) {
  assertPool(pool);
  const parsed = trackUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues[0]?.message || "Invalid track update", 400, "VALIDATION_ERROR");
  }
  const d = parsed.data;
  const sets = [];
  const params = [trackId];

  if (d.isActive !== undefined) { params.push(d.isActive); sets.push(`is_active = $${params.length}`); }
  if (d.name !== undefined) { params.push(d.name); sets.push(`name = $${params.length}`); }
  if (d.description !== undefined) { params.push(d.description); sets.push(`description = $${params.length}`); }
  sets.push("updated_at = NOW()");

  const res = await pool.query(
    `UPDATE hackwarts.tracks SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
    params
  );
  if (!res.rows[0]) throw new AppError("Track not found", 404, "NOT_FOUND");

  await recordAuditLog(pool, {
    actorAdminId: admin.id,
    action: "track.updated",
    targetType: "track",
    targetId: trackId,
    summary: d,
    requestId
  }).catch(() => {});

  return res.rows[0];
}

function escapeLikePattern(term) {
  return String(term || "").replace(/[\\%_]/g, "\\$&");
}

function mapContactRow(r) {
  return {
    ...r,
    reply_note: r.reply_note ?? null,
    replied_at: r.replied_at ?? null,
    replied_by: r.replied_by ?? null,
    replied_by_name: r.replied_by_name ?? null,
    replied_by_email: r.replied_by_email ?? null,
    archived_at: r.archived_at ?? null,
    archived_by: r.archived_by ?? null,
    archived_by_name: r.archived_by_name ?? null,
    archived_by_email: r.archived_by_email ?? null,
    friendlyStatus: CONTACT_FRIENDLY_LABELS[r.status] || r.status
  };
}

export async function listContactMessages(pool, { status, q } = {}) {
  assertPool(pool);

  const cleanStatus = typeof status === "string" ? status.trim() : "";
  if (cleanStatus && !["received", "replied", "archived"].includes(cleanStatus)) {
    throw new AppError("Invalid contact status filter", 400, "VALIDATION_ERROR");
  }

  const cleanQuery = typeof q === "string" ? q.trim().slice(0, 160) : "";

  const countsRes = await pool.query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE status = 'received')::int AS new_messages,
       COUNT(*) FILTER (WHERE status = 'replied')::int AS replied,
       COUNT(*) FILTER (WHERE status = 'archived')::int AS archived
     FROM hackwarts.contact_messages`
  );
  const cRow = countsRes.rows[0] || {};
  const counts = {
    total: Number(cRow.total || 0),
    newMessages: Number(cRow.new_messages || 0),
    replied: Number(cRow.replied || 0),
    archived: Number(cRow.archived || 0)
  };

  const buildFilterClause = (includeReplyNote) => {
    const params = [];
    const clauses = [];
    if (cleanStatus) {
      params.push(cleanStatus);
      clauses.push(`cm.status = $${params.length}`);
    }
    if (cleanQuery) {
      params.push(`%${escapeLikePattern(cleanQuery)}%`);
      const pIdx = params.length;
      const fields = [
        `cm.sender_name ILIKE $${pIdx} ESCAPE '\\'`,
        `cm.sender_email ILIKE $${pIdx} ESCAPE '\\'`,
        `cm.topic ILIKE $${pIdx} ESCAPE '\\'`,
        `cm.message_body ILIKE $${pIdx} ESCAPE '\\'`
      ];
      if (includeReplyNote) {
        fields.push(`COALESCE(cm.reply_note, '') ILIKE $${pIdx} ESCAPE '\\'`);
      }
      clauses.push(`(${fields.join(" OR ")})`);
    }
    return {
      params,
      whereSql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : ""
    };
  };

  let rows;
  try {
    const { params, whereSql } = buildFilterClause(true);
    const res = await pool.query(
      `SELECT cm.id, cm.sender_name, cm.sender_email, cm.topic, cm.message_body, cm.status, cm.created_at,
              cm.reply_note, cm.replied_at, cm.replied_by,
              rep.display_name AS replied_by_name, rep.email AS replied_by_email,
              cm.archived_at, cm.archived_by,
              arc.display_name AS archived_by_name, arc.email AS archived_by_email
       FROM hackwarts.contact_messages cm
       LEFT JOIN hackwarts.admin_profiles rep ON rep.id = cm.replied_by
       LEFT JOIN hackwarts.admin_profiles arc ON arc.id = cm.archived_by
       ${whereSql}
       ORDER BY cm.created_at DESC`,
      params
    );
    rows = res.rows;
  } catch (err) {
    if (err && err.code === "42703") {
      // Graceful fallback when database has not yet applied additive migration 007
      const { params, whereSql } = buildFilterClause(false);
      const fallbackRes = await pool.query(
        `SELECT cm.id, cm.sender_name, cm.sender_email, cm.topic, cm.message_body, cm.status, cm.created_at
         FROM hackwarts.contact_messages cm
         ${whereSql}
         ORDER BY cm.created_at DESC`,
        params
      );
      rows = fallbackRes.rows;
    } else {
      throw err;
    }
  }

  const messageIds = rows.map((r) => r.id);
  const repliesByMessage = new Map();
  if (messageIds.length > 0) {
    try {
      const repRes = await pool.query(
        `SELECT r.id, r.contact_message_id, r.admin_id, r.email_job_id, r.reply_method,
                r.subject, r.body, r.client_request_id, r.created_at,
                ap.display_name AS admin_name, ap.email AS admin_email,
                ej.status AS job_status, ej.provider, ej.provider_message_id,
                ej.attempts, ej.max_attempts, ej.last_error, ej.sent_at, ej.delivered_at
         FROM hackwarts.contact_message_replies r
         LEFT JOIN hackwarts.admin_profiles ap ON ap.id = r.admin_id
         LEFT JOIN hackwarts.email_jobs ej ON ej.id = r.email_job_id
         WHERE r.contact_message_id = ANY($1::uuid[])
         ORDER BY r.created_at DESC`,
        [messageIds]
      );
      for (const rr of repRes.rows || []) {
        if (!repliesByMessage.has(rr.contact_message_id)) {
          repliesByMessage.set(rr.contact_message_id, []);
        }
        repliesByMessage.get(rr.contact_message_id).push({
          ...rr,
          simulated: rr.provider === "mock"
        });
      }
    } catch (err) {
      if (!err || (err.code !== "42P01" && err.code !== "42703")) {
        throw err;
      }
    }
  }

  const messages = rows.map((r) => ({
    ...mapContactRow(r),
    replies: repliesByMessage.get(r.id) || []
  }));
  return {
    messages,
    counts,
    filteredTotal: messages.length
  };
}

export async function updateContactMessageStatus(pool, { messageId, body, admin, requestId }) {
  assertPool(pool);
  const parsed = contactStatusUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues[0]?.message || "Invalid contact status", 400, "VALIDATION_ERROR");
  }
  const targetStatus = parsed.data.status;
  const replyNote = (parsed.data.replyNote || "").trim();

  if (targetStatus === "replied" && !parsed.data.replyRecorded) {
    throw new AppError(
      "Messages can only be marked 'replied' when an actual reply has been sent or recorded",
      400,
      "REPLY_CONFIRMATION_REQUIRED"
    );
  }
  if (targetStatus === "replied" && replyNote.length < 3) {
    throw new AppError(
      "Please enter an internal reply confirmation note (at least 3 characters)",
      400,
      "VALIDATION_ERROR"
    );
  }

  let updatedRow = null;
  try {
    if (targetStatus === "replied") {
      const res = await pool.query(
        `UPDATE hackwarts.contact_messages
         SET status = $2,
             reply_note = $3,
             replied_at = NOW(),
             replied_by = $4
         WHERE id = $1
           AND status <> 'replied'
         RETURNING id, sender_name, sender_email, topic, message_body, status, created_at,
                   reply_note, replied_at, replied_by, archived_at, archived_by`,
        [messageId, targetStatus, replyNote, admin?.id || null]
      );
      updatedRow = res.rows[0] || null;
    } else if (targetStatus === "archived") {
      const res = await pool.query(
        `UPDATE hackwarts.contact_messages
         SET status = $2,
             archived_at = COALESCE(archived_at, NOW()),
             archived_by = COALESCE(archived_by, $3)
         WHERE id = $1
         RETURNING id, sender_name, sender_email, topic, message_body, status, created_at,
                   reply_note, replied_at, replied_by, archived_at, archived_by`,
        [messageId, targetStatus, admin?.id || null]
      );
      updatedRow = res.rows[0] || null;
    } else {
      const res = await pool.query(
        `UPDATE hackwarts.contact_messages
         SET status = $2
         WHERE id = $1
         RETURNING id, sender_name, sender_email, topic, message_body, status, created_at,
                   reply_note, replied_at, replied_by, archived_at, archived_by`,
        [messageId, targetStatus]
      );
      updatedRow = res.rows[0] || null;
    }
  } catch (err) {
    if (err && err.code === "42703") {
      const fallbackRes = await pool.query(
        `UPDATE hackwarts.contact_messages SET status = $2 WHERE id = $1 RETURNING id, sender_name, sender_email, topic, message_body, status, created_at`,
        [messageId, targetStatus]
      );
      updatedRow = fallbackRes.rows[0] || null;
    } else {
      throw err;
    }
  }

  if (!updatedRow) {
    if (targetStatus === "replied") {
      const existing = await pool.query(
        `SELECT id, status FROM hackwarts.contact_messages WHERE id = $1 LIMIT 1`,
        [messageId]
      );
      if (existing.rows[0]?.status === "replied") {
        throw new AppError("This inquiry has already been marked as replied", 409, "ALREADY_REPLIED");
      }
    }
    throw new AppError("Contact message not found", 404, "NOT_FOUND");
  }

  if (targetStatus === "replied") {
    await pool
      .query(
        `INSERT INTO hackwarts.contact_message_replies (contact_message_id, admin_id, reply_method, subject, body)
         VALUES ($1, $2, 'external_confirmation', NULL, $3)`,
        [messageId, admin?.id || null, replyNote]
      )
      .catch(() => {});
  }

  await recordAuditLog(pool, {
    actorAdminId: admin.id,
    action: "contact.status_updated",
    targetType: "contact_message",
    targetId: messageId,
    summary: { status: targetStatus, hasReplyNote: Boolean(replyNote) },
    requestId
  }).catch(() => {});

  return mapContactRow({
    ...updatedRow,
    replied_by_name: targetStatus === "replied" ? (admin?.displayName || null) : updatedRow.replied_by_name,
    replied_by_email: targetStatus === "replied" ? (admin?.email || null) : updatedRow.replied_by_email,
    archived_by_name: targetStatus === "archived" ? (admin?.displayName || null) : updatedRow.archived_by_name,
    archived_by_email: targetStatus === "archived" ? (admin?.email || null) : updatedRow.archived_by_email
  });
}

function isMigration008MissingError(err) {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "42703") return true;
  if (err.code === "23514" && /job_type|email_jobs/i.test(String(err.message || err.constraint || ""))) {
    return true;
  }
  return false;
}

/**
 * Queues a direct dashboard email reply for a stored Owl Post inquiry atomically.
 * Recipient address is resolved exclusively from the stored database record.
 * Keeps contact_messages.status unchanged until worker/provider processing completes.
 */
export async function sendDirectInquiryReply(pool, { messageId, body, admin, requestId, config = null }) {
  assertPool(pool);

  if (
    body &&
    typeof body === "object" &&
    ["to", "cc", "bcc", "recipient", "recipientEmail"].some((k) => Object.prototype.hasOwnProperty.call(body, k))
  ) {
    throw new AppError(
      "Recipient email addresses are resolved exclusively from the stored inquiry and cannot be overridden",
      400,
      "RECIPIENT_OVERRIDE_FORBIDDEN"
    );
  }

  const parsed = inquiryReplySchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues[0]?.message || "Invalid direct reply payload", 400, "VALIDATION_ERROR");
  }

  const { subject, message } = parsed.data;
  const effectiveReqId =
    parsed.data.clientRequestId ||
    `srv-${crypto.createHash("sha256").update(`${messageId}:${subject}:${message}`).digest("hex").slice(0, 24)}`;
  const emailMode = config?.emailMode || "mock";

  const client =
    typeof pool.connect === "function"
      ? await pool.connect()
      : { query: (...args) => pool.query(...args), release() {} };

  let txOpen = false;
  let replayResult = null;
  let created = null;

  try {
    await client.query("BEGIN");
    txOpen = true;

    const inqRes = await client.query(
      `SELECT id, sender_name, sender_email, topic, message_body, status, created_at
       FROM hackwarts.contact_messages
       WHERE id = $1
       FOR UPDATE`,
      [messageId]
    );
    const inquiry = inqRes.rows[0];
    if (!inquiry) {
      throw new AppError("Contact message not found", 404, "NOT_FOUND");
    }
    if (inquiry.status === "archived") {
      throw new AppError(
        "Cannot send direct email replies to archived inquiries",
        409,
        "ARCHIVED_INQUIRY_BLOCKED"
      );
    }

    // Check idempotent replay for matching clientRequestId on this inquiry
    let existingReplay = null;
    try {
      const repCheck = await client.query(
        `SELECT r.id, r.contact_message_id, r.admin_id, r.email_job_id, r.reply_method,
                r.subject, r.body, r.client_request_id, r.created_at,
                ej.status AS job_status, ej.provider, ej.delivery_mode, ej.provider_message_id,
                ej.attempts, ej.max_attempts, ej.last_error, ej.sent_at, ej.delivered_at
         FROM hackwarts.contact_message_replies r
         LEFT JOIN hackwarts.email_jobs ej ON ej.id = r.email_job_id
         WHERE r.contact_message_id = $1 AND r.client_request_id = $2
         LIMIT 1`,
        [messageId, effectiveReqId]
      );
      existingReplay = repCheck.rows[0] || null;
    } catch (err) {
      if (isMigration008MissingError(err)) {
        throw new AppError(
          "Direct email replies require database migration 008 (008_owl_post_direct_replies.sql) before replies can be queued.",
          503,
          "MIGRATION_008_REQUIRED"
        );
      }
      throw err;
    }

    if (existingReplay) {
      if (existingReplay.subject === subject && existingReplay.body === message) {
        await client.query("ROLLBACK");
        txOpen = false;
        replayResult = {
          idempotentReplay: true,
          inquiryStatus: inquiry.status,
          simulatedMode: emailMode === "mock",
          reply: {
            ...existingReplay,
            admin_name: admin?.displayName ?? null,
            admin_email: admin?.email ?? null,
            simulated: existingReplay.delivery_mode
              ? existingReplay.delivery_mode === "mock"
              : (existingReplay.provider ? existingReplay.provider === "mock" : emailMode === "mock")
          }
        };
      } else {
        throw new AppError(
          "A different reply was already submitted with this request identifier",
          409,
          "IDEMPOTENCY_CONFLICT"
        );
      }
    }

    if (!replayResult) {
      // Prevent concurrent duplicate queued/processing reply for the same inquiry
      const inFlightRes = await client.query(
        `SELECT r.id, ej.id AS email_job_id, ej.status
         FROM hackwarts.contact_message_replies r
         JOIN hackwarts.email_jobs ej ON ej.id = r.email_job_id
         WHERE r.contact_message_id = $1
           AND ej.status IN ('pending', 'processing')
         LIMIT 1`,
        [messageId]
      );
      if (inFlightRes.rows[0]) {
        throw new AppError(
          "A direct email reply for this inquiry is currently queued or processing. Wait for it to finish before sending another.",
          409,
          "DUPLICATE_REPLY_IN_FLIGHT"
        );
      }

      const idempotencyKey = `inquiry_reply:${inquiry.id}:${effectiveReqId}`;
      const jobPayload = {
        contactMessageId: inquiry.id,
        topic: inquiry.topic,
        subject,
        replyBody: message,
        adminId: admin?.id || null,
        adminName: admin?.displayName || null,
        emailMode,
        inquiryCreatedAt: inquiry.created_at
      };

      let jobRow;
      try {
        const jobRes = await client.query(
          `INSERT INTO hackwarts.email_jobs (
             idempotency_key,
             team_id,
             participant_id,
             job_type,
             recipient_email,
             recipient_name,
             payload,
             status,
             provider,
             delivery_mode,
             max_attempts
           ) VALUES ($1, NULL, NULL, 'inquiry_reply', $2, $3, $4::jsonb, 'pending', $5, $5, 5)
           RETURNING id, status, provider, delivery_mode, attempts, max_attempts, created_at`,
          [idempotencyKey, inquiry.sender_email, inquiry.sender_name, JSON.stringify(jobPayload), emailMode]
        );
        jobRow = jobRes.rows[0];
      } catch (err) {
        if (isMigration008MissingError(err)) {
          throw new AppError(
            "Direct email replies require database migration 008 (008_owl_post_direct_replies.sql) before replies can be queued.",
            503,
            "MIGRATION_008_REQUIRED"
          );
        }
        throw err;
      }

      const repInsert = await client.query(
        `INSERT INTO hackwarts.contact_message_replies (
           contact_message_id,
           admin_id,
           email_job_id,
           reply_method,
           subject,
           body,
           client_request_id
         ) VALUES ($1, $2, $3, 'direct_email', $4, $5, $6)
         RETURNING id, contact_message_id, admin_id, email_job_id, reply_method, subject, body, client_request_id, created_at`,
        [inquiry.id, admin?.id || null, jobRow.id, subject, message, effectiveReqId]
      );
      const replyRow = repInsert.rows[0];

      await client.query("COMMIT");
      txOpen = false;

      created = {
        idempotentReplay: false,
        inquiryStatus: inquiry.status,
        simulatedMode: emailMode === "mock",
        reply: {
          ...replyRow,
          admin_name: admin?.displayName ?? null,
          admin_email: admin?.email ?? null,
          job_status: jobRow.status,
          provider: jobRow.provider ?? null,
          delivery_mode: jobRow.delivery_mode ?? emailMode,
          provider_message_id: null,
          attempts: jobRow.attempts ?? 0,
          max_attempts: jobRow.max_attempts ?? 5,
          last_error: null,
          sent_at: null,
          delivered_at: null,
          simulated: emailMode === "mock"
        }
      };
    }
  } catch (err) {
    if (txOpen) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw err;
  } finally {
    client.release();
  }

  if (replayResult) return replayResult;

  await recordAuditLog(pool, {
    actorAdminId: admin.id,
    action: "inquiry_reply.submitted",
    targetType: "contact_message",
    targetId: messageId,
    summary: { replyId: created.reply.id, emailJobId: created.reply.email_job_id, emailMode },
    requestId
  }).catch(() => {});

  await recordAuditLog(pool, {
    actorAdminId: admin.id,
    action: "inquiry_reply.queued",
    targetType: "email_job",
    targetId: created.reply.email_job_id,
    summary: { contactMessageId: messageId, replyId: created.reply.id, emailMode },
    requestId
  }).catch(() => {});

  return created;
}

export async function listOrganizers(pool) {
  assertPool(pool);
  const res = await pool.query(
    `SELECT id, email, display_name, role, is_active, created_at, updated_at FROM hackwarts.admin_profiles ORDER BY created_at ASC`
  );
  return res.rows;
}

async function assertNotLastActiveSuperAdmin(dbClient, targetId) {
  const activeRes = await dbClient.query(
    `SELECT id FROM hackwarts.admin_profiles WHERE role = 'super_admin' AND is_active = true FOR UPDATE`
  );
  const activeIds = (activeRes.rows || []).map((r) => r.id);
  const remaining = activeIds.filter((id) => id !== targetId);
  if (activeIds.includes(targetId) && remaining.length === 0) {
    throw new AppError(
      "Cannot deactivate the last active Super Admin account",
      409,
      "LAST_SUPER_ADMIN_PROTECTED"
    );
  }
}

export async function createOrUpdateOrganizer(pool, { body, admin, requestId }) {
  assertPool(pool);
  const parsed = organizerUpsertSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues[0]?.message || "Invalid organizer payload", 400, "VALIDATION_ERROR");
  }
  const d = parsed.data;
  if (d.id === admin.id && d.isActive === false) {
    throw new AppError("Cannot demote or disable your own active super_admin account", 400, "SELF_LOCKOUT_PREVENTED");
  }

  const client = await pool.connect();
  let row;
  try {
    await client.query("BEGIN");
    if (d.isActive === false) {
      await assertNotLastActiveSuperAdmin(client, d.id);
    }

    const res = await client.query(
      `
        INSERT INTO hackwarts.admin_profiles (id, email, display_name, role, is_active)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (id) DO UPDATE SET
          email = EXCLUDED.email,
          display_name = EXCLUDED.display_name,
          role = EXCLUDED.role,
          is_active = EXCLUDED.is_active,
          updated_at = NOW()
        RETURNING id, email, display_name, role, is_active, created_at, updated_at
      `,
      [d.id, d.email, d.displayName, d.role, d.isActive]
    );
    row = res.rows[0];

    await recordAuditLog(client, {
      actorAdminId: admin.id,
      action: "organizer.upserted",
      targetType: "admin_profile",
      targetId: d.id,
      summary: { role: d.role, isActive: d.isActive },
      requestId
    });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  return row;
}

export async function updateOrganizerProfile(pool, { organizerId, body, admin, requestId }) {
  assertPool(pool);
  const parsed = organizerUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues[0]?.message || "Invalid organizer update", 400, "VALIDATION_ERROR");
  }
  const d = parsed.data;
  if (organizerId === admin.id && (d.isActive === false || (d.role && d.role !== "super_admin"))) {
    throw new AppError("Cannot demote or disable your own active super_admin account", 400, "SELF_LOCKOUT_PREVENTED");
  }

  const client = await pool.connect();
  let row;
  try {
    await client.query("BEGIN");
    if (d.isActive === false) {
      await assertNotLastActiveSuperAdmin(client, organizerId);
    }

    const sets = [];
    const params = [organizerId];
    if (d.role !== undefined) { params.push(d.role); sets.push(`role = $${params.length}`); }
    if (d.isActive !== undefined) { params.push(d.isActive); sets.push(`is_active = $${params.length}`); }
    if (d.displayName !== undefined) { params.push(d.displayName); sets.push(`display_name = $${params.length}`); }
    sets.push("updated_at = NOW()");

    const res = await client.query(
      `UPDATE hackwarts.admin_profiles SET ${sets.join(", ")} WHERE id = $1 RETURNING id, email, display_name, role, is_active, updated_at`,
      params
    );
    if (!res.rows[0]) throw new AppError("Organizer profile not found", 404, "NOT_FOUND");
    row = res.rows[0];

    await recordAuditLog(client, {
      actorAdminId: admin.id,
      action: "organizer.updated",
      targetType: "admin_profile",
      targetId: organizerId,
      summary: d,
      requestId
    });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  return row;
}

export async function listAuditLogs(pool, { limit = 100 } = {}) {
  assertPool(pool);
  const safeLimit = Math.max(1, Math.min(300, Number(limit) || 100));
  const res = await pool.query(
    `
      SELECT
        l.id, l.action, l.target_type, l.target_id, l.summary, l.request_id, l.created_at,
        a.display_name AS actor_name, a.email AS actor_email, a.role AS actor_role
      FROM hackwarts.audit_logs l
      LEFT JOIN hackwarts.admin_profiles a ON a.id = l.actor_admin_id
      ORDER BY l.created_at DESC
      LIMIT $1
    `,
    [safeLimit]
  );
  return res.rows;
}

function getIstYmd(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function shiftYmdDays(ymd, deltaDays) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function resolveIstDateRange({ datePreset = "all", dateFrom = "", dateTo = "", now = new Date() } = {}) {
  const todayIst = getIstYmd(now);
  if (datePreset === "today") {
    return {
      fromIso: `${todayIst}T00:00:00+05:30`,
      toIso: `${todayIst}T23:59:59.999+05:30`
    };
  }
  if (datePreset === "7d") {
    return {
      fromIso: `${shiftYmdDays(todayIst, -6)}T00:00:00+05:30`,
      toIso: `${todayIst}T23:59:59.999+05:30`
    };
  }
  if (datePreset === "30d") {
    return {
      fromIso: `${shiftYmdDays(todayIst, -29)}T00:00:00+05:30`,
      toIso: `${todayIst}T23:59:59.999+05:30`
    };
  }
  if (datePreset === "custom" || dateFrom || dateTo) {
    return {
      fromIso: dateFrom ? `${dateFrom}T00:00:00+05:30` : null,
      toIso: dateTo ? `${dateTo}T23:59:59.999+05:30` : null
    };
  }
  return { fromIso: null, toIso: null };
}

const EMAIL_JOB_TYPE_LABELS = Object.freeze({
  registration_confirmation: "Registration Confirmation",
  shortlisting_notification: "Shortlisting Notification",
  approval_notification: "Approval Notification",
  participant_pass: "Participant Entry Pass",
  rejection_notification: "Rejection Notification",
  cancellation_notification: "Cancellation Notification",
  withdrawal_confirmation: "Withdrawal Confirmation",
  finalist_pack: "Finalist Team Passes",
  inquiry_reply: "Owl Post Reply"
});

function formatHumanEmailJobType(jobType) {
  if (!jobType) return "Email Notification";
  if (EMAIL_JOB_TYPE_LABELS[jobType]) return EMAIL_JOB_TYPE_LABELS[jobType];
  return String(jobType)
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

function findMatchingJobTypesByLabel(searchTerm) {
  const clean = String(searchTerm || "").trim().toLowerCase();
  if (!clean) return [];
  return Object.entries(EMAIL_JOB_TYPE_LABELS)
    .filter(([key, label]) => label.toLowerCase().includes(clean) || key.toLowerCase().includes(clean))
    .map(([key]) => key);
}

export async function listEmailJobs(pool, { query = {}, status, config = null, now = new Date() } = {}) {
  assertPool(pool);
  const rawInput = {
    ...(query && typeof query === "object" ? query : {}),
    ...(status !== undefined && (!query || query.status === undefined) ? { status } : {})
  };
  const parsed = emailJobsQuerySchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      parsed.error.issues[0]?.message || "Invalid email queue query parameters",
      400,
      "VALIDATION_ERROR"
    );
  }

  const f = parsed.data;
  const { fromIso, toIso } = resolveIstDateRange({
    datePreset: f.datePreset || "all",
    dateFrom: f.dateFrom,
    dateTo: f.dateTo,
    now
  });

  const buildFilterClause = (hasDeliveryModeCol) => {
    const params = [];
    const clauses = [];

    if (f.status) {
      params.push(f.status);
      clauses.push(`j.status = $${params.length}`);
    }
    if (f.jobType) {
      params.push(f.jobType);
      clauses.push(`j.job_type = $${params.length}`);
    }
    if (f.deliveryMode) {
      if (hasDeliveryModeCol) {
        params.push(f.deliveryMode);
        clauses.push(`j.delivery_mode = $${params.length}`);
      } else if (f.deliveryMode !== "unknown") {
        clauses.push("1 = 0");
      }
    }
    if (fromIso) {
      params.push(fromIso);
      clauses.push(`j.created_at >= $${params.length}::timestamptz`);
    }
    if (toIso) {
      params.push(toIso);
      clauses.push(`j.created_at <= $${params.length}::timestamptz`);
    }
    if (f.q) {
      params.push(`%${escapeLikePattern(f.q)}%`);
      const pIdx = params.length;
      const labelMatches = findMatchingJobTypesByLabel(f.q);
      let labelClause = "";
      if (labelMatches.length > 0) {
        params.push(labelMatches);
        labelClause = ` OR j.job_type = ANY($${params.length}::text[])`;
      }
      clauses.push(
        `(` +
          `j.recipient_email ILIKE $${pIdx} ESCAPE '\\' OR ` +
          `COALESCE(j.recipient_name, '') ILIKE $${pIdx} ESCAPE '\\' OR ` +
          `COALESCE(t.reference_code, '') ILIKE $${pIdx} ESCAPE '\\' OR ` +
          `j.job_type ILIKE $${pIdx} ESCAPE '\\' OR ` +
          `j.id::text ILIKE $${pIdx} ESCAPE '\\'` +
          `${labelClause}` +
          `)`
      );
    }

    return {
      params,
      whereSql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : ""
    };
  };

  let countsRow = {};
  try {
    const countsRes = await pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
        COUNT(*) FILTER (WHERE status = 'processing')::int AS processing,
        COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
        COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
        COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter,
        COUNT(*) FILTER (WHERE delivery_mode = 'mock' AND status IN ('sent', 'delivered'))::int AS simulated_jobs,
        COUNT(*) FILTER (WHERE delivery_mode = 'mock')::int AS mock_mode_jobs,
        COUNT(*) FILTER (WHERE delivery_mode IN ('resend','gmail') AND status IN ('sent', 'delivered'))::int AS live_provider_accepted,
        COUNT(*) FILTER (WHERE delivery_mode = 'unknown')::int AS unknown_mode_jobs
      FROM hackwarts.email_jobs
    `);
    countsRow = countsRes.rows[0] || {};
  } catch (err) {
    if (err?.code !== "42703") throw err;
    const fallbackCountsRes = await pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
        COUNT(*) FILTER (WHERE status = 'processing')::int AS processing,
        COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
        COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
        COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter
      FROM hackwarts.email_jobs
    `);
    countsRow = {
      ...(fallbackCountsRes.rows[0] || {}),
      simulated_jobs: 0,
      mock_mode_jobs: 0,
      live_provider_accepted: 0,
      unknown_mode_jobs: Number(fallbackCountsRes.rows[0]?.total || 0)
    };
  }

  const offset = (f.page - 1) * f.pageSize;
  let totalMatching = 0;
  let jobs = [];

  try {
    const { params, whereSql } = buildFilterClause(true);
    const countRes = await pool.query(
      `
        SELECT COUNT(*)::int AS filtered_total
        FROM hackwarts.email_jobs j
        LEFT JOIN hackwarts.teams t ON t.id = j.team_id
        ${whereSql}
      `,
      params
    );
    totalMatching = Number(countRes.rows[0]?.filtered_total || 0);

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rowsRes = await pool.query(
      `
        SELECT
          j.id, j.idempotency_key, j.team_id, j.participant_id, j.job_type,
          j.recipient_email, j.recipient_name, j.status, j.attempts, j.max_attempts,
          j.next_attempt_at, j.locked_at, j.provider, j.delivery_mode, j.provider_message_id,
          j.last_error, j.sent_at, j.delivered_at, j.created_at, j.updated_at,
          t.reference_code, t.team_name
        FROM hackwarts.email_jobs j
        LEFT JOIN hackwarts.teams t ON t.id = j.team_id
        ${whereSql}
        ORDER BY j.created_at DESC, j.id DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}
      `,
      [...params, f.pageSize, offset]
    );
    jobs = rowsRes.rows;
  } catch (err) {
    if (err?.code !== "42703") throw err;
    const { params, whereSql } = buildFilterClause(false);
    const countRes = await pool.query(
      `
        SELECT COUNT(*)::int AS filtered_total
        FROM hackwarts.email_jobs j
        LEFT JOIN hackwarts.teams t ON t.id = j.team_id
        ${whereSql}
      `,
      params
    );
    totalMatching = Number(countRes.rows[0]?.filtered_total || 0);

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rowsRes = await pool.query(
      `
        SELECT
          j.id, j.idempotency_key, j.team_id, j.participant_id, j.job_type,
          j.recipient_email, j.recipient_name, j.status, j.attempts, j.max_attempts,
          j.next_attempt_at, j.locked_at, j.provider, 'unknown'::text AS delivery_mode, j.provider_message_id,
          j.last_error, j.sent_at, j.delivered_at, j.created_at, j.updated_at,
          t.reference_code, t.team_name
        FROM hackwarts.email_jobs j
        LEFT JOIN hackwarts.teams t ON t.id = j.team_id
        ${whereSql}
        ORDER BY j.created_at DESC, j.id DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}
      `,
      [...params, f.pageSize, offset]
    );
    jobs = rowsRes.rows;
  }

  const totalPages = Math.max(1, Math.ceil(totalMatching / f.pageSize));
  const counts = {
    total: Number(countsRow.total || 0),
    pending: Number(countsRow.pending || 0),
    processing: Number(countsRow.processing || 0),
    sent: Number(countsRow.sent || 0),
    delivered: Number(countsRow.delivered || 0),
    failed: Number(countsRow.failed || 0),
    deadLetter: Number(countsRow.dead_letter || 0),
    simulatedJobs: Number(countsRow.simulated_jobs || 0),
    mockModeJobs: Number(countsRow.mock_mode_jobs || 0),
    liveProviderAccepted: Number(countsRow.live_provider_accepted || 0),
    unknownModeJobs: Number(countsRow.unknown_mode_jobs || 0)
  };

  const environment = {
    emailMode: config ? config.emailMode : null,
    workerEnabled: config ? Boolean(config.emailWorkerEnabled) : null
  };

  return {
    jobs,
    environment,
    counts,
    pagination: {
      page: f.page,
      pageSize: f.pageSize,
      totalMatching,
      totalPages
    }
  };
}

function sanitizeDiagnosticErrorMessage(raw) {
  if (!raw) return null;
  return String(raw)
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "[redacted-db-url]")
    .replace(/\b(re|whsec|eyJ)_[A-Za-z0-9._-]+/g, "[redacted-token]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .slice(0, 320);
}

export function translateEmailError(rawError, { status, deliveryMode, attempts = 0, maxAttempts = 5 } = {}) {
  const msg = String(rawError || "").trim();
  const lower = msg.toLowerCase();

  if (lower.includes("unknown delivery mode")) {
    return {
      code: "UNKNOWN_DELIVERY_MODE",
      summary: "Unknown historical delivery mode — automatic and manual dispatch are blocked to protect legacy records.",
      sanitizedError: sanitizeDiagnosticErrorMessage(msg)
    };
  }
  if (lower.includes("delivery_mode") || lower.includes("email_mode=mock") || lower.includes("mismatch")) {
    return {
      code: "DELIVERY_MODE_MISMATCH",
      summary: "Delivery mode mismatch — a live job cannot be processed while the worker is in Mock mode.",
      sanitizedError: sanitizeDiagnosticErrorMessage(msg)
    };
  }
  if (lower.includes("invalidated") || lower.includes("not active") || lower.includes("superseded")) {
    return {
      code: "PASS_INVALIDATED",
      summary: "Invalidated participant pass or superseded team status — delivery was cancelled permanently.",
      sanitizedError: sanitizeDiagnosticErrorMessage(msg)
    };
  }
  if (lower.includes("429") || lower.includes("rate limit") || lower.includes("too many requests")) {
    return {
      code: "RATE_LIMITED",
      summary: "Provider rate limit reached — Resend temporarily throttled requests.",
      sanitizedError: sanitizeDiagnosticErrorMessage(msg)
    };
  }
  if (lower.includes("invalid") && (lower.includes("email") || lower.includes("recipient"))) {
    return {
      code: "INVALID_RECIPIENT",
      summary: "Invalid recipient email address rejected by the delivery provider.",
      sanitizedError: sanitizeDiagnosticErrorMessage(msg)
    };
  }
  if (lower.includes("not configured") || lower.includes("api key") || lower.includes("unavailable") || lower.includes("503") || lower.includes("econn")) {
    return {
      code: "PROVIDER_UNAVAILABLE",
      summary: "Delivery provider unavailable or not configured at the time of attempt.",
      sanitizedError: sanitizeDiagnosticErrorMessage(msg)
    };
  }
  if (status === "dead_letter" && attempts >= maxAttempts) {
    return {
      code: "MAX_ATTEMPTS_REACHED",
      summary: "Maximum retry attempts reached without successful delivery.",
      sanitizedError: sanitizeDiagnosticErrorMessage(msg)
    };
  }
  if (status === "failed" || status === "dead_letter" || msg) {
    return {
      code: "TEMPORARY_FAILURE",
      summary: "Temporary delivery failure occurred during processing.",
      sanitizedError: sanitizeDiagnosticErrorMessage(msg)
    };
  }
  return null;
}

export function evaluateEmailRetryEligibility(job, attachmentInfo = null) {
  if (!job) {
    return { eligible: false, code: "NOT_FOUND", reason: "Email job record was not found." };
  }
  if (job.status === "sent" || job.status === "delivered") {
    return {
      eligible: false,
      code: "ALREADY_PROCESSED",
      reason: "Already processed or delivered jobs cannot be retried."
    };
  }
  if (job.status === "pending" || job.status === "processing") {
    return {
      eligible: false,
      code: "IN_PROGRESS",
      reason: "Jobs that are currently pending or processing cannot be manually retried."
    };
  }
  if (job.delivery_mode === "unknown") {
    return {
      eligible: false,
      code: "UNKNOWN_DELIVERY_MODE",
      reason: "Unknown historical delivery mode — manual retry is blocked to prevent unintended live dispatch."
    };
  }
  if (job.job_type==="finalist_pack" && job.team_status!=="approved")
    return {eligible:false,code:"PASS_INVALIDATED",reason:"This team no longer has eligible passes."};
  if (job.gmailReserved)
    return {eligible:false,code:"GMAIL_RESERVED",reason:"Gmail submission already attempted. Verify Sent mail."};
  if (job.job_type === "participant_pass" && attachmentInfo && !attachmentInfo.downloadable) {
    return {
      eligible: false,
      code: "PASS_INVALIDATED",
      reason: attachmentInfo.unavailableReason || "Participant entry pass is invalidated or team is not approved."
    };
  }
  const attempts = Number(job.attempts ?? 0);
  const maxAttempts = Number(job.max_attempts ?? 5);
  if (attempts >= maxAttempts) {
    return {
      eligible: false,
      code: "MAX_ATTEMPTS_REACHED",
      reason:
        "Maximum delivery attempts reached. This email cannot be retried automatically or manually under the current retry policy."
    };
  }
  return {
    eligible: true,
    code: "ELIGIBLE",
    reason: null
  };
}

function formatTimelineProviderLabel(provider) {
  if (provider === "mock") return "Mock Simulator";
  if (provider === "gmail") return "Gmail";
  if (provider === "resend") return "Resend";
  return provider ? String(provider) : "Not recorded";
}

function buildEmailJobPreview(job) {
  const payload = job?.payload && typeof job.payload === "object" ? job.payload : {};

  if(job.job_type==="finalist_pack"){
    return {...renderEmailTemplate(job),available:true,accuracy:"reconstructed",isHtmlSupported:true,
      accuracyNote:"Team leader only. "+payload.teamSize+" individual PDFs. View passes in Teams & Passes."};
  }
  if (job.job_type === "inquiry_reply") {
    if (typeof payload.replyBody !== "string" || !payload.replyBody.trim()) {
      return {
        available: false,
        accuracy: "unavailable",
        accuracyNote: "Email preview unavailable for this record.",
        subject: payload.subject || null,
        text: null,
        html: null,
        isHtmlSupported: false
      };
    }
    const rendered = renderEmailTemplate({
      ...job,
      payload: {
        ...payload,
        topic: payload.topic || "General Inquiry"
      }
    });
    return {
      available: true,
      accuracy: "authoritative",
      accuracyNote: "Preview generated from the saved reply.",
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html || null,
      isHtmlSupported: Boolean(rendered.html)
    };
  }

  const hasMinContext = Boolean(payload.referenceCode || payload.teamName || job.reference_code || job.team_name);
  if (!hasMinContext) {
    return {
      available: false,
      accuracy: "unavailable",
      accuracyNote: "Email preview unavailable for this record.",
      subject: null,
      text: null,
      html: null,
      isHtmlSupported: false
    };
  }

  const rendered = renderEmailTemplate({
    ...job,
    payload: {
      ...payload,
      referenceCode: payload.referenceCode || job.reference_code || "Pending",
      teamName: payload.teamName || job.team_name || "Your Team"
    }
  });

  return {
    available: true,
    accuracy: "reconstructed",
    accuracyNote: "Reconstructed preview. The original email may have looked different.",
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html || null,
    isHtmlSupported: Boolean(rendered.html)
  };
}

function isReliableEventCorrelation(auditLog, job, jobTimestampIso, expectedActions) {
  if (!auditLog?.created_at || !jobTimestampIso) return false;
  if (!expectedActions.includes(auditLog.action)) return false;
  const summaryJobId = auditLog.summary?.emailJobId;
  if (summaryJobId && summaryJobId !== job.id) return false;
  if (!summaryJobId && auditLog.target_type === "email_job" && auditLog.target_id !== job.id) return false;
  if (!summaryJobId && auditLog.target_type !== "email_job") return false;
  const deltaMs = Math.abs(new Date(auditLog.created_at).getTime() - new Date(jobTimestampIso).getTime());
  return Number.isFinite(deltaMs) && deltaMs <= 10_000;
}

export function buildEmailJobTimeline(job, auditRows = []) {
  const events = [];
  const consumedAuditIndices = new Set();

  if (job.created_at) {
    const modeDesc =
      job.delivery_mode === "mock"
        ? "Mock mode"
        : job.delivery_mode === "gmail" ? "Gmail" : job.delivery_mode === "resend"
          ? "Live / Resend mode"
          : "Unknown / Historical mode";
    events.push({
      type: "created",
      label: "Job Created",
      timestamp: job.created_at,
      details: [`Queued for ${formatHumanEmailJobType(job.job_type)} (${modeDesc})`],
      detail: `Queued for ${formatHumanEmailJobType(job.job_type)} (${modeDesc})`
    });
  }

  const actionLabels = {
    "inquiry_reply.submitted": "Reply Submitted by Organizer",
    "inquiry_reply.queued": "Reply Queued",
    "inquiry_reply.retried": "Manual Retry Requested",
    "email_job.retried": "Manual Retry Requested",
    "inquiry_reply.failed": "Delivery Attempt Failed",
    "inquiry_reply.simulated": "Simulated Successfully",
    "inquiry_reply.processed": "Processed by Provider",
    "inquiry_reply.delivered": "Delivery Confirmed via Webhook"
  };

  if (job.sent_at) {
    const isMockMode = job.delivery_mode === "mock";
    const isHistoricalMock = job.delivery_mode === "unknown" && job.provider === "mock";
    const expectedActions = isMockMode || isHistoricalMock ? ["inquiry_reply.simulated"] : ["inquiry_reply.processed"];

    let matchedAuditIdx = -1;
    for (let i = auditRows.length - 1; i >= 0; i--) {
      if (isReliableEventCorrelation(auditRows[i], job, job.sent_at, expectedActions)) {
        matchedAuditIdx = i;
        break;
      }
    }

    const details = [];
    if (job.provider) {
      details.push(`Provider: ${formatTimelineProviderLabel(job.provider)}`);
    }
    if (isMockMode || isHistoricalMock) {
      details.push("Simulated delivery — no external email dispatched.");
    }
    if (matchedAuditIdx >= 0) {
      consumedAuditIndices.add(matchedAuditIdx);
      if (auditRows[matchedAuditIdx].actor_name) {
        details.push(`Administrator: ${auditRows[matchedAuditIdx].actor_name}`);
      }
    }

    const label = isMockMode
      ? "Simulated Successfully"
      : isHistoricalMock
        ? "Historical Mock Processing Completed"
        : "Sent to Provider";

    events.push({
      type: "sent",
      label,
      timestamp: job.sent_at,
      details,
      detail: details.join(" | ") || null
    });
  }

  if (job.delivered_at) {
    const isHistoricalMock = job.delivery_mode === "unknown" && job.provider === "mock";
    let matchedDelivIdx = -1;
    for (let i = auditRows.length - 1; i >= 0; i--) {
      if (
        !consumedAuditIndices.has(i) &&
        isReliableEventCorrelation(auditRows[i], job, job.delivered_at, ["inquiry_reply.delivered"])
      ) {
        matchedDelivIdx = i;
        break;
      }
    }

    const details = [];
    if (job.provider) {
      details.push(`Provider: ${formatTimelineProviderLabel(job.provider)}`);
    }
    if (isHistoricalMock) {
      details.push("Simulated delivery — no external email dispatched.");
    } else {
      details.push("Confirmed delivery event recorded");
    }
    if (matchedDelivIdx >= 0) {
      consumedAuditIndices.add(matchedDelivIdx);
      if (auditRows[matchedDelivIdx].actor_name) {
        details.push(`Administrator: ${auditRows[matchedDelivIdx].actor_name}`);
      }
    }

    events.push({
      type: "delivered",
      label: isHistoricalMock ? "Historical Mock Delivery Recorded" : "Delivered",
      timestamp: job.delivered_at,
      details,
      detail: details.join(" | ") || null
    });
  }

  for (let i = 0; i < auditRows.length; i++) {
    if (consumedAuditIndices.has(i)) continue;
    const log = auditRows[i];
    if (!log?.created_at) continue;
    const details = ["Source: Audit Log"];
    if (log.actor_name) {
      details.push(`Administrator: ${log.actor_name}`);
    }
    events.push({
      type: log.action,
      label: actionLabels[log.action] || log.action,
      timestamp: log.created_at,
      details,
      detail: details.join(" | ")
    });
  }

  if ((job.status === "failed" || job.status === "dead_letter") && job.updated_at) {
    const details = [`Source: Job Record (${job.attempts ?? 0} of ${job.max_attempts ?? 5} attempts recorded)`];
    events.push({
      type: job.status,
      label: job.status === "dead_letter" ? "Moved to Dead Letter" : "Last Recorded Failure",
      timestamp: job.updated_at,
      details,
      detail: details[0]
    });
  }

  events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  return {
    events,
    incompleteAttemptHistory: (job.attempts || 0) > 0,
    historyNote:
      (job.attempts || 0) > 0
        ? "Detailed per-attempt timestamps are not stored individually in the current schema; showing recorded job and audit milestones."
        : null
  };
}

export async function getEmailJobDetail(pool, { jobId, config = null } = {}) {
  assertPool(pool);
  const idParsed = emailJobIdParamSchema.safeParse({ id: jobId });
  if (!idParsed.success) {
    throw new AppError(idParsed.error.issues[0]?.message || "Invalid email job identifier", 400, "VALIDATION_ERROR");
  }

  let row = null;
  try {
    const res = await pool.query(
      `
        SELECT
          j.id, j.idempotency_key, j.team_id, j.participant_id, j.job_type,
          j.recipient_email, j.recipient_name, j.payload, j.status, j.attempts, j.max_attempts,
          j.next_attempt_at, j.locked_at, j.provider, j.delivery_mode, j.provider_message_id,
          j.last_error, j.sent_at, j.delivered_at, j.created_at, j.updated_at,
          t.reference_code, t.team_name, t.status AS team_status
        FROM hackwarts.email_jobs j
        LEFT JOIN hackwarts.teams t ON t.id = j.team_id
        WHERE j.id = $1
        LIMIT 1
      `,
      [idParsed.data.id]
    );
    row = res.rows[0] || null;
  } catch (err) {
    if (err?.code !== "42703") throw err;
    const fallbackRes = await pool.query(
      `
        SELECT
          j.id, j.idempotency_key, j.team_id, j.participant_id, j.job_type,
          j.recipient_email, j.recipient_name, j.payload, j.status, j.attempts, j.max_attempts,
          j.next_attempt_at, j.locked_at, j.provider, 'unknown'::text AS delivery_mode, j.provider_message_id,
          j.last_error, j.sent_at, j.delivered_at, j.created_at, j.updated_at,
          t.reference_code, t.team_name, t.status AS team_status
        FROM hackwarts.email_jobs j
        LEFT JOIN hackwarts.teams t ON t.id = j.team_id
        WHERE j.id = $1
        LIMIT 1
      `,
      [idParsed.data.id]
    );
    row = fallbackRes.rows[0] || null;
  }

  if (!row) {
    throw new AppError("Email job not found", 404, "NOT_FOUND");
  }

  if(row.delivery_mode==="gmail")row.gmailReserved=Boolean((await pool.query("SELECT 1 FROM hackwarts.gmail_reservations WHERE job_id=$1",[row.id])).rowCount);
  let attachment = { applicable: false };
  if (row.job_type === "participant_pass") {
    let passData = null;
    if (row.participant_id && row.team_id) {
      passData = await findActivePassForEmailJob(pool, {
        participantId: row.participant_id,
        teamId: row.team_id
      }).catch(() => null);
    }
    if (!passData) {
      attachment = {
        applicable: true,
        label: "Hackwarts Entry Pass",
        format: "PDF",
        passCode: row.payload?.passCode || null,
        passStatus: null,
        teamStatus: row.team_status || null,
        downloadable: false,
        downloadUrl: null,
        unavailableReason: "Participant pass record is unavailable or no longer linked."
      };
    } else {
      const canDownload = passData.pass_status === "active" && passData.team_status === "approved";
      attachment = {
        applicable: true,
        label: "Hackwarts Entry Pass",
        format: "PDF",
        passCode: passData.pass_code,
        passStatus: passData.pass_status,
        teamStatus: passData.team_status,
        downloadable: canDownload,
        downloadUrl: canDownload ? `/api/admin/passes/${encodeURIComponent(passData.pass_id)}/pdf` : null,
        unavailableReason: canDownload
          ? null
          : "Official pass PDF is unavailable because the pass is invalidated or the team is not approved."
      };
    }
  }

  let auditRows = [];
  try {
    const auditRes = await pool.query(
      `
        SELECT l.action, l.created_at, l.target_type, l.target_id, l.summary, a.display_name AS actor_name
        FROM hackwarts.audit_logs l
        LEFT JOIN hackwarts.admin_profiles a ON a.id = l.actor_admin_id
        WHERE (l.target_type = 'email_job' AND l.target_id = $1)
           OR (l.summary->>'emailJobId' = $1)
        ORDER BY l.created_at ASC
        LIMIT 50
      `,
      [row.id]
    );
    auditRows = auditRes.rows || [];
  } catch {
    auditRows = [];
  }

  const preview = buildEmailJobPreview(row);
  const diagnostics = translateEmailError(row.last_error, {
    status: row.status,
    deliveryMode: row.delivery_mode,
    attempts: row.attempts,
    maxAttempts: row.max_attempts
  });
  const retryEligibility = evaluateEmailRetryEligibility(row, attachment);
  const timeline = buildEmailJobTimeline(row, auditRows);
  const remainingAttempts = Math.max(0, Number(row.max_attempts ?? 5) - Number(row.attempts ?? 0));

  const job = {
    id: row.id,
    idempotency_key: row.idempotency_key,
    job_type: row.job_type,
    human_job_type: formatHumanEmailJobType(row.job_type),
    recipient_email: row.recipient_email,
    recipient_name: row.recipient_name || null,
    reference_code: row.reference_code || null,
    team_name: row.team_name || null,
    contact_message_id: row.payload?.contactMessageId || null,
    subject: preview.subject || row.payload?.subject || null,
    status: row.status,
    delivery_mode: row.delivery_mode || "unknown",
    provider: row.provider || null,
    provider_message_id: row.provider_message_id || null,
    attempts: Number(row.attempts ?? 0),
    max_attempts: Number(row.max_attempts ?? 5),
    remaining_attempts: remainingAttempts,
    created_at: row.created_at || null,
    locked_at: row.locked_at || null,
    sent_at: row.sent_at || null,
    delivered_at: row.delivered_at || null,
    failed_at: row.status === "failed" || row.status === "dead_letter" ? row.updated_at || null : null,
    next_attempt_at: row.status === "failed" && Number(row.attempts ?? 0) < Number(row.max_attempts ?? 5) ? row.next_attempt_at || null : null
  };

  return {
    job,
    preview,
    attachment,
    diagnostics,
    retryEligibility,
    timeline,
    environment: {
      emailMode: config ? config.emailMode : null,
      workerEnabled: config ? Boolean(config.emailWorkerEnabled) : null
    }
  };
}

export async function retryEmailJob(pool, { jobId, admin, requestId }) {
  assertPool(pool);
  const idParsed = emailJobIdParamSchema.safeParse({ id: jobId });
  if (!idParsed.success) {
    throw new AppError(idParsed.error.issues[0]?.message || "Invalid email job identifier", 400, "VALIDATION_ERROR");
  }

  const client =
    typeof pool.connect === "function"
      ? await pool.connect()
      : { query: (...args) => pool.query(...args), release() {} };

  let updatedRow = null;
  let txOpen = false;
  try {
    await client.query("BEGIN");
    txOpen = true;

    let currentRes;
    try {
      currentRes = await client.query(
        `
          SELECT id, job_type, team_id, participant_id, status, attempts, max_attempts, payload, delivery_mode
          FROM hackwarts.email_jobs
          WHERE id = $1
          FOR UPDATE
        `,
        [idParsed.data.id]
      );
    } catch (err) {
      if (err?.code !== "42703") throw err;
      currentRes = await client.query(
        `
          SELECT id, job_type, team_id, participant_id, status, attempts, max_attempts, payload
          FROM hackwarts.email_jobs
          WHERE id = $1
          FOR UPDATE
        `,
        [idParsed.data.id]
      );
    }

    const existing = currentRes.rows[0] || null;
    if (!existing) {
      throw new AppError("Email job not found", 404, "NOT_FOUND");
    }

    const effectiveDeliveryMode =
      existing.delivery_mode || (existing.payload?.emailMode === "mock" ? "mock" : "unknown");

    if (existing.status !== "failed" && existing.status !== "dead_letter") {
      throw new AppError("Only failed or dead-letter email jobs can be manually retried", 409, "RETRY_NOT_ALLOWED");
    }

    if (effectiveDeliveryMode === "unknown") {
      throw new AppError(
        "Cannot retry email jobs with an unknown historical delivery mode",
        409,
        "UNKNOWN_DELIVERY_MODE_RETRY_BLOCKED"
      );
    }

    if(effectiveDeliveryMode==="gmail" && (await client.query("SELECT 1 FROM hackwarts.gmail_reservations WHERE job_id=$1",[existing.id])).rowCount)
      throw new AppError("Gmail submission already attempted. Verify Sent mail.",409,"GMAIL_RESERVED");
    if(existing.job_type==="finalist_pack" && !(await client.query("SELECT 1 FROM hackwarts.teams WHERE id=$1 AND status='approved'",[existing.team_id])).rowCount)
      throw new AppError("Team no longer eligible.",409,"PASS_INVALIDATED");
    if (existing.job_type === "participant_pass") {
      const passRow = await findActivePassForEmailJob(client, {
        participantId: existing.participant_id,
        teamId: existing.team_id
      }).catch(() => null);
      if (!passRow || passRow.pass_status !== "active" || passRow.team_status !== "approved") {
        throw new AppError(
          "Cannot retry participant entry pass email because the pass is invalidated or the team is not approved",
          409,
          "PASS_INVALIDATED_RETRY_BLOCKED"
        );
      }
    }

    const attempts = Number(existing.attempts ?? 0);
    const maxAttempts = Number(existing.max_attempts ?? 5);
    if (attempts >= maxAttempts) {
      throw new AppError(
        "Maximum delivery attempts reached. This email cannot be retried automatically or manually under the current retry policy.",
        409,
        "MAX_ATTEMPTS_REACHED"
      );
    }

    let updRes;
    try {
      updRes = await client.query(
        `
          UPDATE hackwarts.email_jobs
          SET status = 'pending', next_attempt_at = NOW(), locked_at = NULL, locked_by = NULL, updated_at = NOW()
          WHERE id = $1 AND status IN ('failed', 'dead_letter') AND attempts < max_attempts
          RETURNING id, job_type, status, attempts, payload, delivery_mode
        `,
        [idParsed.data.id]
      );
    } catch (err) {
      if (err?.code !== "42703") throw err;
      updRes = await client.query(
        `
          UPDATE hackwarts.email_jobs
          SET status = 'pending', next_attempt_at = NOW(), locked_at = NULL, locked_by = NULL, updated_at = NOW()
          WHERE id = $1 AND status IN ('failed', 'dead_letter') AND attempts < max_attempts
          RETURNING id, job_type, status, attempts, payload
        `,
        [idParsed.data.id]
      );
    }

    updatedRow = updRes.rows[0] || null;
    if (!updatedRow) {
      throw new AppError("Only failed or dead-letter email jobs can be manually retried", 409, "RETRY_NOT_ALLOWED");
    }

    await client.query("COMMIT");
    txOpen = false;
  } catch (err) {
    if (txOpen) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw err;
  } finally {
    client.release();
  }

  const deliveryMode = updatedRow.delivery_mode || (updatedRow.payload?.emailMode === "mock" ? "mock" : "unknown");
  await recordAuditLog(pool, {
    actorAdminId: admin.id,
    action: updatedRow.job_type === "inquiry_reply" ? "inquiry_reply.retried" : "email_job.retried",
    targetType: updatedRow.job_type === "inquiry_reply" ? "contact_message" : "email_job",
    targetId: updatedRow.payload?.contactMessageId || idParsed.data.id,
    summary: { jobType: updatedRow.job_type, emailJobId: idParsed.data.id, deliveryMode },
    requestId
  }).catch(() => {});

  return updatedRow;
}

export async function buildOfficialPassPdfByPassId(pool, passId) {
  assertPool(pool);
  const lookup = await pool.query(
    `SELECT participant_id, team_id FROM hackwarts.participant_passes WHERE id = $1 LIMIT 1`,
    [passId]
  );
  const refRow = lookup.rows[0];
  if (!refRow) throw new AppError("Participant pass not found", 404, "NOT_FOUND");

  const passData = await findActivePassForEmailJob(pool, {
    participantId: refRow.participant_id,
    teamId: refRow.team_id
  });
  if (!passData) throw new AppError("Participant pass details not found", 404, "NOT_FOUND");
  if (passData.pass_status !== "active" || passData.team_status !== "approved") {
    throw new AppError("Official pass is invalidated or team is not approved", 409, "PASS_INVALIDATED");
  }

  const buffer = await generateParticipantPassPdf({
    participantName: passData.participant_name,
    teamName: passData.team_name,
    referenceCode: passData.reference_code,
    passCode: passData.pass_code,
    trackName: passData.track_name,
    eventName: passData.event_name,
    organizer: passData.organizer,
    eventStartAt: passData.event_start_at,
    eventEndAt: passData.event_end_at,
    timezone: passData.timezone,
    venue: passData.venue,
    passStatus: passData.pass_status
  });

  return { passCode: passData.pass_code, buffer };
}
