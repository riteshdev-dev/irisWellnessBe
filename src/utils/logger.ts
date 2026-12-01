import { mkdirSync } from "node:fs";
import path from "node:path";
import winston from "winston";

const line = winston.format.printf(({ timestamp, level, message }) => {
  return `[${timestamp}] ${level}: ${message}`;
});

const transports: winston.transport[] = [
  new winston.transports.Console({
    format: winston.format.combine(
      winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
      line,
    ),
  }),
];

if (process.env.LOG_TO_FILE === "true") {
  mkdirSync(path.resolve("logs"), { recursive: true });
  transports.push(
    new winston.transports.File({
      filename: path.resolve("logs", "app.log"),
      maxsize: 5_000_000,
      maxFiles: 3,
    }),
  );
}

export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL ?? "info",
  format: winston.format.combine(
    winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
    winston.format.errors({ stack: true }),
    line,
  ),
  transports,
});
