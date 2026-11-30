import "dotenv/config";
import app from "./app.js";
import { assertEnv, env } from "./config/env.js";
import { logger } from "./utils/logger.js";

assertEnv();

const port = env().port;

app.listen(port, () => {
  logger.info(`IRISH Wellness API running on port ${port} (OTP_PROVIDER=${env().otpProvider})`);
});
