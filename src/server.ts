import "dotenv/config";
import app from "./app.js";
import pool from "./config/database.js";
import { assertEnv, env } from "./config/env.js";
import { logger } from "./utils/logger.js";

assertEnv();

const port = env().port;

const server = app.listen(port, () => {
  logger.info(`IRISH Wellness API running on port ${port} (OTP_PROVIDER=${env().otpProvider})`);
});

server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Received ${signal}. Closing the HTTP server.`);
  server.close(() => {
    pool
      .end()
      .then(() => {
        process.exit(0);
      })
      .catch((error: unknown) => {
        logger.error(error instanceof Error ? error.message : "Failed to close the database pool");
        process.exit(1);
      });
  });
  setTimeout(() => {
    logger.error("Forced shutdown after 15 seconds.");
    process.exit(1);
  }, 15_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
