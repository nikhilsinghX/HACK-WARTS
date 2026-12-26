/**
 * Parameterized readiness queries executed against the runtime PostgreSQL pool.
 */
export async function verifyReadinessQueries(client, requiredMigrations) {
  await client.query("SELECT 1 AS ok");

  if (!requiredMigrations || requiredMigrations.length === 0) {
    return { ok: true, missing: [] };
  }

  const result = await client.query(
    "SELECT version FROM hackwarts.schema_migrations WHERE version = ANY($1::text[])",
    [requiredMigrations]
  );
  const applied = new Set((result.rows || []).map((row) => row.version));
  const missing = requiredMigrations.filter((version) => !applied.has(version));

  return {
    ok: missing.length === 0,
    missing
  };
}
