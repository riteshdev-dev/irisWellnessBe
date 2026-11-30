import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { env } from "../config/env.js";

function encryptionKey(): Buffer {
  const secret = process.env.PASSPORT_ENCRYPTION_KEY?.trim() || env().jwtSecret;
  return createHash("sha256").update(`iris-passport:${secret}`).digest();
}

export function normalizePassportNumber(value: string): string | null {
  const compact = value.trim().toUpperCase().replace(/[\s-]+/g, "");
  if (!/^[A-Z0-9]{5,20}$/.test(compact)) {
    return null;
  }
  return compact;
}

export function maskPassportNumber(value: string | null | undefined): string | null {
  if (!value) return null;
  const compact = value.replace(/[\s-]+/g, "");
  if (compact.length <= 4) return "••••";
  return `${"•".repeat(Math.max(4, compact.length - 4))}${compact.slice(-4)}`;
}

export function encryptPassportNumber(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64");
}

export function decryptPassportNumber(payload: string): string {
  const buffer = Buffer.from(payload, "base64");
  if (buffer.length < 29) {
    throw new Error("Invalid passport payload.");
  }
  const iv = buffer.subarray(0, 12);
  const tag = buffer.subarray(12, 28);
  const encrypted = buffer.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
