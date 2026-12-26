import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { env } from "../config/env.js";
import { createMigrationPool } from "../database/pool.js";

const MIN_PASSWORD_LENGTH = 16;
const MAX_PASSWORD_LENGTH = 128;

function sanitizeErrorText(err) {
  const raw = err && typeof err.message === "string" ? err.message : "Database role setup failed";
  return raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "[REDACTED_URI]");
}

/**
 * Validates password rules without exposing the password value in errors.
 */
export function validateRolePassword(password, confirmation) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long`);
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password must not exceed ${MAX_PASSWORD_LENGTH} characters`);
  }
  if (password.includes("\0")) {
    throw new Error("Password must not contain NUL bytes");
  }
  if (password !== confirmation) {
    throw new Error("Passwords do not match");
  }
}

/**
 * Escapes a PostgreSQL literal password cleanly via pg.escapeLiteral for ALTER ROLE.
 * Note: PostgreSQL ALTER ROLE does not accept parameterized ($1) password placeholders.
 */
export function buildAlterRoleStatement(password) {
  validateRolePassword(password, password);
  const escaped = pg.escapeLiteral(password);
  return `ALTER ROLE hackwarts_app WITH LOGIN PASSWORD ${escaped}`;
}

/**
 * Reads a password from stdin while masking typed characters in interactive TTY sessions.
 */
export function promptMaskedPassword(
  promptText,
  { stdin = process.stdin, stdout = process.stdout } = {}
) {
  if (!stdin.isTTY) {
    return new Promise((resolve, reject) => {
      const rl = readline.createInterface({ input: stdin, terminal: false });
      rl.once("line", (line) => {
        rl.close();
        resolve(line.replace(/\r?\n$/, ""));
      });
      rl.once("error", reject);
    });
  }

  return new Promise((resolve, reject) => {
    const chars = [];
    const wasRaw = Boolean(stdin.isRaw);

    function cleanup() {
      stdin.removeListener("data", onData);
      if (typeof stdin.setRawMode === "function") {
        try {
          stdin.setRawMode(wasRaw);
        } catch {
          // Ignore terminal cleanup failures
        }
      }
      stdin.pause();
    }

    function onData(chunk) {
      const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
      for (const ch of text) {
        if (ch === "\r" || ch === "\n") {
          stdout.write("\n");
          cleanup();
          resolve(chars.join(""));
          return;
        }
        if (ch === "\u0003") {
          stdout.write("\n");
          cleanup();
          reject(new Error("Password entry aborted"));
          return;
        }
        if (ch === "\u0008" || ch === "\u007f") {
          if (chars.length > 0) {
            chars.pop();
            stdout.write("\b \b");
          }
          continue;
        }
        if (ch >= " ") {
          chars.push(ch);
          stdout.write("*");
        }
      }
    }

    stdout.write(promptText);
    if (typeof stdin.setRawMode === "function") {
      stdin.setRawMode(true);
    }
    stdin.resume();
    stdin.on("data", onData);
  });
}

/**
 * Prompts for and configures LOGIN + password on existing hackwarts_app role via DATABASE_MIGRATION_URL.
 */
export async function configureAppRole({
  envConfig = env,
  poolFactory = createMigrationPool,
  promptFn = promptMaskedPassword,
  stdout = process.stdout
} = {}) {
  if (!envConfig || !envConfig.databaseMigrationUrl) {
    throw new Error(
      "DATABASE_MIGRATION_URL is not configured in backend/.env. Set it before running db:setup-role."
    );
  }

  const password = await promptFn("Enter new password for hackwarts_app (min 16 chars): ");
  const confirmation = await promptFn("Confirm new password for hackwarts_app: ");
  validateRolePassword(password, confirmation);

  const alterSql = buildAlterRoleStatement(password);
  const pool = poolFactory(envConfig);
  let client;

  try {
    client = await pool.connect();

    const roleCheck = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", ["hackwarts_app"]);
    if (!roleCheck.rows || roleCheck.rows.length === 0) {
      throw new Error("Role hackwarts_app does not exist. Run 'npm run db:migrate' first.");
    }

    await client.query(alterSql);
    stdout.write(
      JSON.stringify({
        success: true,
        role: "hackwarts_app",
        loginEnabled: true,
        privilegesPreserved: true
      }) + "\n"
    );
  } finally {
    if (client && typeof client.release === "function") {
      client.release();
    }
    if (pool && typeof pool.end === "function") {
      await pool.end().catch(() => {});
    }
  }
}

async function main() {
  try {
    await configureAppRole();
  } catch (err) {
    console.error(JSON.stringify({ success: false, error: sanitizeErrorText(err) }));
    process.exitCode = 1;
  }
}

const isDirectExecution =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main();
}
