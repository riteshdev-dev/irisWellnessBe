import "dotenv/config";
import { Pool, type PoolConfig } from "pg";
import { logger } from "../utils/logger.js";

let loggedPoolConnect = false;

function databaseSsl(): PoolConfig["ssl"] {
  const mode = (process.env.DB_SSL ?? "").trim().toLowerCase();
  if (mode !== "true" && mode !== "require") {
    return undefined;
  }

  return {
    rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === "true",
  };
}

const statementTimeout = Number(process.env.DB_STATEMENT_TIMEOUT_MS) || 30_000;

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max: Number(process.env.DB_POOL_MAX) || 10,
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 10_000,
  statement_timeout: statementTimeout,
  ssl: databaseSsl(),
});

pool.on("connect", () => {
  if (loggedPoolConnect) {
    return;
  }
  loggedPoolConnect = true;
  logger.info("PostgreSQL connected successfully");
});

pool.on("error", (error) => {
  logger.error(error instanceof Error ? error.message : "PostgreSQL connection error");
});

export async function initAuthDatabase(): Promise<void> {
  try {
    await pool.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS password_hash TEXT;

      ALTER TABLE otp_verifications
        ADD COLUMN IF NOT EXISTS purpose VARCHAR(30) NOT NULL DEFAULT 'login';

      CREATE INDEX IF NOT EXISTS otp_verifications_user_purpose_idx
        ON otp_verifications (user_id, purpose, created_at DESC);
    `);
    logger.info("Auth database schema initialized successfully");
  } catch (error) {
    logger.error(error instanceof Error ? error.message : "Auth database initialization error");
  }
}

// Automatically ensure auth schema exists
initAuthDatabase().catch((err) => {
  console.error("Failed to run initAuthDatabase:", err);
});

export default pool;
