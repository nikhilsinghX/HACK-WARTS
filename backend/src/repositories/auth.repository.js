/**
 * Reads organizer profiles and manages revocable server-side admin sessions.
 */
export async function findActiveOrganizerByEmail(pool, email) {
  const result = await pool.query(
    `
      SELECT id, email, display_name, role, is_active, created_at
      FROM hackwarts.admin_profiles
      WHERE LOWER(email) = LOWER($1)
      LIMIT 1
    `,
    [email]
  );
  return result.rows[0] || null;
}

export async function findActiveOrganizerById(pool, adminId) {
  const result = await pool.query(
    `
      SELECT id, email, display_name, role, is_active, created_at
      FROM hackwarts.admin_profiles
      WHERE id = $1
      LIMIT 1
    `,
    [adminId]
  );
  return result.rows[0] || null;
}

export async function createAdminSession(pool, { adminId, tokenHash, expiresAt }) {
  const result = await pool.query(
    `
      INSERT INTO hackwarts.admin_sessions (
        admin_id,
        token_hash,
        expires_at
      ) VALUES ($1, $2, $3)
      RETURNING id, expires_at
    `,
    [adminId, tokenHash, expiresAt]
  );
  return result.rows[0];
}

export async function findValidSessionWithAdmin(pool, tokenHash) {
  const result = await pool.query(
    `
      SELECT
        s.id AS session_id,
        s.expires_at,
        s.revoked_at,
        a.id AS admin_id,
        a.email,
        a.display_name,
        a.role,
        a.is_active
      FROM hackwarts.admin_sessions s
      JOIN hackwarts.admin_profiles a ON a.id = s.admin_id
      WHERE s.token_hash = $1
      LIMIT 1
    `,
    [tokenHash]
  );
  return result.rows[0] || null;
}

export async function revokeAdminSession(pool, tokenHash) {
  const result = await pool.query(
    `
      UPDATE hackwarts.admin_sessions
      SET revoked_at = NOW()
      WHERE token_hash = $1 AND revoked_at IS NULL
      RETURNING id, admin_id
    `,
    [tokenHash]
  );
  return result.rows[0] || null;
}
