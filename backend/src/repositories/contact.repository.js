/**
 * Stores public Owl Post contact submissions cleanly via parameterized SQL.
 */
export async function createContactMessage(pool, input) {
  const result = await pool.query(
    `
      INSERT INTO hackwarts.contact_messages (
        sender_name,
        sender_email,
        topic,
        message_body,
        status
      ) VALUES ($1, $2, $3, $4, 'received')
      RETURNING id, status, created_at
    `,
    [input.name, input.email, input.topic, input.message]
  );

  const row = result.rows[0];
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at
  };
}
