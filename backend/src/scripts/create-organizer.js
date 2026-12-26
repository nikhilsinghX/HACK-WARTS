import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { env } from "../config/env.js";
import { ORGANIZER_ROLES } from "../config/permissions.js";
import { createMigrationPool } from "../database/pool.js";
import { normalizeEmail } from "../utils/registration.js";

const cliSchema = z.object({
  id: z.string().uuid("User ID must match the Supabase Auth user UUID"),
  email: z.string().trim().email().transform((v) => normalizeEmail(v)),
  displayName: z.string().trim().min(2).max(120),
  role: z.enum(ORGANIZER_ROLES).default("super_admin")
});

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--id") args.id = argv[++i];
    else if (token === "--email") args.email = argv[++i];
    else if (token === "--name") args.displayName = argv[++i];
    else if (token === "--role") args.role = argv[++i];
  }
  return args;
}

/**
 * Provisions an active Super Admin organizer row linked to an existing Supabase Auth UID.
 */
export async function upsertOrganizerProfile(client, rawArgs) {
  const parsed = cliSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((i) => i.message).join("; "));
  }
  const { id, email, displayName, role } = parsed.data;

  const res = await client.query(
    `
      INSERT INTO hackwarts.admin_profiles (id, email, display_name, role, is_active)
      VALUES ($1, $2, $3, $4, true)
      ON CONFLICT (id) DO UPDATE SET
        email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        role = EXCLUDED.role,
        is_active = true,
        updated_at = NOW()
      RETURNING id, email, display_name, role, is_active
    `,
    [id, email, displayName, role]
  );
  return res.rows[0];
}

async function main() {
  if (!env.databaseMigrationUrl) {
    console.error("DATABASE_MIGRATION_URL is required to provision organizer profiles.");
    process.exitCode = 1;
    return;
  }

  const parsedArgs = parseArgs(process.argv.slice(2));
  const pool = createMigrationPool(env);
  let client;
  try {
    client = await pool.connect();
    const row = await upsertOrganizerProfile(client, parsedArgs);
    console.log(JSON.stringify({ success: true, organizer: row }));
  } catch (err) {
    console.error(JSON.stringify({ success: false, error: err?.message || "Provision failed" }));
    process.exitCode = 1;
  } finally {
    if (client) client.release();
    await pool.end().catch(() => {});
  }
}

const isDirectExecution =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) main();
