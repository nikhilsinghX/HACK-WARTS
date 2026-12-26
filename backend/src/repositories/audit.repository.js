/**
 * Append-only audit log writer for sensitive administrative actions (never logs secrets or full PII).
 */
export async function recordAuditLog(
  dbClientOrPool,
  { actorAdminId = null, action, targetType, targetId, summary = {}, requestId = null }
) {
  if (!dbClientOrPool) return;
  await dbClientOrPool.query(
    `
      INSERT INTO hackwarts.audit_logs (
        actor_admin_id,
        action,
        target_type,
        target_id,
        summary,
        request_id
      ) VALUES ($1, $2, $3, $4, $5::jsonb, $6)
    `,
    [
      actorAdminId,
      action,
      targetType,
      String(targetId),
      JSON.stringify(summary || {}),
      requestId || null
    ]
  );
}
