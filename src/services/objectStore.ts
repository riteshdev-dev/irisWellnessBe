import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { logger } from "../utils/logger.js";

const publicDir = path.resolve("public");
const legacyUploadsDir = path.resolve("uploads");
const passportsDir = path.resolve("storage", "private", "passports");

let s3ClientInstance: S3Client | undefined;
let cachedRegion: string | undefined;

export function usingRemoteStorage(): boolean {
  return env().storage.provider === "s3";
}

function getBucket(): string {
  const bucket = env().storage.s3Bucket;
  if (!bucket) {
    throw new AppError(500, "AWS_S3_BUCKET is not configured.");
  }
  return bucket;
}

export function getS3Client(): S3Client {
  const region = env().storage.awsRegion;
  if (!s3ClientInstance || cachedRegion !== region) {
    // Uses AWS SDK default credential provider chain (EC2 IAM role in production).
    s3ClientInstance = new S3Client({ region });
    cachedRegion = region;
  }
  return s3ClientInstance;
}

const KNOWN_KEY_PREFIXES = [
  "users/profile-photos/",
  "users/passports/",
  "courses/thumbnails/",
  "courses/videos/",
  "courses/documents/",
  "certificates/",
  "website/",
  // Legacy prefixes retained for backward compatibility with existing DB rows and local paths
  "uploads/",
  "passports/",
  "course/",
  "video/",
  "documents/",
  "legacy-uploads/",
] as const;

/**
 * Normalizes a stored DB path or request path into a safe, leading-slash-free key.
 */
export function logicalKey(inputPath: string): string {
  if (!inputPath || typeof inputPath !== "string") {
    throw new AppError(404, "File not found.");
  }

  let decoded = inputPath;
  try {
    decoded = decodeURIComponent(inputPath);
  } catch {
    decoded = inputPath;
  }

  const normalized = decoded.replace(/\\/g, "/").trim();
  if (normalized.includes("..") || normalized.includes("\0")) {
    throw new AppError(400, "Invalid file path.");
  }

  const clean = normalized.replace(/^\/+/, "").split("?")[0].split("#")[0];
  if (!clean) {
    throw new AppError(404, "File not found.");
  }

  if (KNOWN_KEY_PREFIXES.some((prefix) => clean.startsWith(prefix))) {
    return clean;
  }

  // Bare filename from legacy course thumbnail / PDF uploads stored directly in uploads/
  if (!clean.includes("/")) {
    return `legacy-uploads/${clean}`;
  }

  throw new AppError(400, "Invalid file path.");
}

/**
 * Maps legacy path formats to the structured S3 key layout for migration and fallback lookups.
 */
export function legacyToStructuredS3Key(inputPath: string): string {
  const clean = logicalKey(inputPath);

  if (
    clean.startsWith("users/") ||
    clean.startsWith("courses/") ||
    clean.startsWith("certificates/") ||
    clean.startsWith("website/")
  ) {
    return clean;
  }
  if (clean.startsWith("uploads/")) {
    return `users/profile-photos/${clean.slice("uploads/".length)}`;
  }
  if (clean.startsWith("passports/")) {
    return `users/passports/${clean.slice("passports/".length)}`;
  }
  if (clean.startsWith("course/")) {
    return `courses/documents/${clean.slice("course/".length)}`;
  }
  if (clean.startsWith("video/")) {
    return `courses/videos/${clean.slice("video/".length)}`;
  }
  if (clean.startsWith("documents/")) {
    return `certificates/${clean.slice("documents/".length)}`;
  }
  if (clean.startsWith("legacy-uploads/")) {
    const filename = clean.slice("legacy-uploads/".length);
    if (filename.toLowerCase().endsWith(".pdf")) {
      return `courses/documents/${filename}`;
    }
    return `courses/thumbnails/${filename}`;
  }
  return clean;
}

function containedPath(root: string, relative: string): string {
  const target = path.resolve(root, relative);
  const comparison = path.relative(root, target);
  if (comparison.startsWith("..") || path.isAbsolute(comparison)) {
    throw new AppError(403, "Access denied.");
  }
  return target;
}

/**
 * Resolves a logical or structured key to its deterministic local filesystem path.
 */
export function localPathForKey(key: string): string {
  const safe = logicalKey(key);

  if (safe.startsWith("users/profile-photos/")) {
    return containedPath(path.join(publicDir, "uploads"), safe.slice("users/profile-photos/".length));
  }
  if (safe.startsWith("users/passports/")) {
    return containedPath(passportsDir, safe.slice("users/passports/".length));
  }
  if (safe.startsWith("courses/thumbnails/")) {
    return containedPath(path.join(legacyUploadsDir, "thumbnails"), safe.slice("courses/thumbnails/".length));
  }
  if (safe.startsWith("courses/documents/")) {
    return containedPath(path.join(publicDir, "course"), safe.slice("courses/documents/".length));
  }
  if (safe.startsWith("courses/videos/")) {
    return containedPath(path.join(publicDir, "video"), safe.slice("courses/videos/".length));
  }
  if (safe.startsWith("certificates/")) {
    return containedPath(path.join(publicDir, "documents"), safe.slice("certificates/".length));
  }
  if (safe.startsWith("passports/")) {
    return containedPath(passportsDir, safe.slice("passports/".length));
  }
  if (safe.startsWith("legacy-uploads/")) {
    return containedPath(legacyUploadsDir, safe.slice("legacy-uploads/".length));
  }
  if (safe.startsWith("uploads/")) {
    return containedPath(path.join(publicDir, "uploads"), safe.slice("uploads/".length));
  }
  if (safe.startsWith("website/")) {
    return containedPath(path.join(publicDir, "website"), safe.slice("website/".length));
  }
  if (safe.startsWith("course/")) {
    return containedPath(path.join(publicDir, "course"), safe.slice("course/".length));
  }
  if (safe.startsWith("video/")) {
    return containedPath(path.join(publicDir, "video"), safe.slice("video/".length));
  }
  if (safe.startsWith("documents/")) {
    return containedPath(path.join(publicDir, "documents"), safe.slice("documents/".length));
  }

  throw new AppError(400, "Invalid file path.");
}

function isNotFoundS3Error(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return (
    err.name === "NotFound" ||
    err.name === "NoSuchKey" ||
    err.Code === "NoSuchKey" ||
    err.$metadata?.httpStatusCode === 404
  );
}

/**
 * Uploads a Buffer or Readable stream to S3 (using multipart Upload for scalability) or local disk.
 */
export async function putObject(
  key: string,
  body: Buffer | Readable,
  contentType: string,
): Promise<void> {
  const safe = logicalKey(key);

  if (usingRemoteStorage()) {
    try {
      const upload = new Upload({
        client: getS3Client(),
        params: {
          Bucket: getBucket(),
          Key: safe,
          Body: body,
          ContentType: contentType,
        },
        partSize: 5 * 1024 * 1024,
        queueSize: 3,
        leavePartsOnError: false,
      });
      await upload.done();
      return;
    } catch (error) {
      logger.error("S3 upload failed", { key: safe, error: error instanceof Error ? error.message : String(error) });
      throw new AppError(502, "File upload to cloud storage failed. Please try again.");
    }
  }

  const filePath = localPathForKey(safe);
  await mkdir(path.dirname(filePath), { recursive: true });
  if (Buffer.isBuffer(body)) {
    await writeFile(filePath, body);
  } else {
    await pipeline(body, createWriteStream(filePath));
  }
}

export async function putBytes(key: string, body: Buffer, contentType: string): Promise<void> {
  return putObject(key, body, contentType);
}

/**
 * Resolves the active S3/local key, checking the structured equivalent if a legacy key is absent.
 */
export async function resolveExistingKey(inputPath: string): Promise<string | null> {
  const primary = logicalKey(inputPath);
  if (await existsKeyExact(primary)) {
    return primary;
  }
  const structured = legacyToStructuredS3Key(primary);
  if (structured !== primary && (await existsKeyExact(structured))) {
    return structured;
  }
  // If structured key requested locally, also check bare legacy-uploads/ fallback
  if (!usingRemoteStorage() && primary.startsWith("courses/thumbnails/")) {
    const bare = `legacy-uploads/${primary.slice("courses/thumbnails/".length)}`;
    if (await existsKeyExact(bare)) return bare;
  }
  return null;
}

async function existsKeyExact(key: string): Promise<boolean> {
  const safe = logicalKey(key);
  if (usingRemoteStorage()) {
    try {
      await getS3Client().send(new HeadObjectCommand({ Bucket: getBucket(), Key: safe }));
      return true;
    } catch (error) {
      if (isNotFoundS3Error(error)) return false;
      logger.warn("S3 HeadObject check failed", { key: safe, error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  try {
    await access(localPathForKey(safe));
    return true;
  } catch {
    return false;
  }
}

export async function existsKey(key: string): Promise<boolean> {
  return Boolean(await resolveExistingKey(key));
}

export async function headObject(
  key: string,
): Promise<{ exists: boolean; contentLength?: number; contentType?: string }> {
  const safe = logicalKey(key);
  if (usingRemoteStorage()) {
    try {
      const res = await getS3Client().send(new HeadObjectCommand({ Bucket: getBucket(), Key: safe }));
      return {
        exists: true,
        contentLength: res.ContentLength,
        contentType: res.ContentType,
      };
    } catch (error) {
      if (isNotFoundS3Error(error)) return { exists: false };
      throw error;
    }
  }

  try {
    const info = await stat(localPathForKey(safe));
    return { exists: true, contentLength: info.size };
  } catch {
    return { exists: false };
  }
}

export async function readBytes(key: string): Promise<Buffer> {
  const resolved = await resolveExistingKey(key);
  if (!resolved) {
    throw new AppError(404, "File not found.");
  }

  if (usingRemoteStorage()) {
    try {
      const result = await getS3Client().send(
        new GetObjectCommand({
          Bucket: getBucket(),
          Key: resolved,
        }),
      );
      if (!result.Body) {
        throw new AppError(404, "File not found.");
      }
      return Buffer.from(await result.Body.transformToByteArray());
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (isNotFoundS3Error(error)) throw new AppError(404, "File not found.");
      logger.error("S3 readBytes failed", { key: resolved, error: error instanceof Error ? error.message : String(error) });
      throw new AppError(502, "Failed to retrieve file from cloud storage.");
    }
  }

  try {
    return await readFile(localPathForKey(resolved));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(404, "File not found.");
  }
}

export async function getObjectStream(key: string): Promise<{
  stream: Readable;
  contentType?: string;
  contentLength?: number;
  etag?: string;
}> {
  const resolved = await resolveExistingKey(key);
  if (!resolved) {
    throw new AppError(404, "File not found.");
  }

  if (usingRemoteStorage()) {
    try {
      const result = await getS3Client().send(
        new GetObjectCommand({
          Bucket: getBucket(),
          Key: resolved,
        }),
      );
      if (!result.Body) {
        throw new AppError(404, "File not found.");
      }
      return {
        stream: result.Body as Readable,
        contentType: result.ContentType,
        contentLength: result.ContentLength,
        etag: result.ETag,
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (isNotFoundS3Error(error)) throw new AppError(404, "File not found.");
      logger.error("S3 getObjectStream failed", { key: resolved, error: error instanceof Error ? error.message : String(error) });
      throw new AppError(502, "Failed to stream file from cloud storage.");
    }
  }

  const filePath = localPathForKey(resolved);
  const info = await stat(filePath).catch(() => null);
  if (!info) throw new AppError(404, "File not found.");
  return {
    stream: createReadStream(filePath),
    contentLength: info.size,
  };
}

export async function deleteKey(key: string): Promise<void> {
  const safe = logicalKey(key);
  if (usingRemoteStorage()) {
    const candidates = new Set([safe, legacyToStructuredS3Key(safe)]);
    for (const candidate of candidates) {
      try {
        await getS3Client().send(new DeleteObjectCommand({ Bucket: getBucket(), Key: candidate }));
      } catch (error) {
        logger.warn("S3 delete failed", { key: candidate, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return;
  }

  await rm(localPathForKey(safe), { force: true });
}

export async function replaceObject(
  oldKey: string | null | undefined,
  newKey: string,
  body: Buffer | Readable,
  contentType: string,
): Promise<void> {
  await putObject(newKey, body, contentType);
  if (oldKey && oldKey !== newKey) {
    await deleteKey(oldKey).catch(() => undefined);
  }
}

export async function signedGetUrl(
  key: string,
  options?: {
    downloadName?: string;
    inlineName?: string;
    contentType?: string;
    expiresInSeconds?: number;
  },
): Promise<string> {
  const resolved = await resolveExistingKey(key);
  if (!resolved) {
    throw new AppError(404, "File not found.");
  }
  if (!usingRemoteStorage()) {
    throw new AppError(500, "S3 presigned URLs are only available when STORAGE_PROVIDER=s3.");
  }

  const defaultExpires = env().storage.urlExpiresSeconds;
  const expiresIn = options?.expiresInSeconds ?? defaultExpires;
  const disposition = options?.downloadName
    ? `attachment; filename="${options.downloadName.replace(/"/g, "")}"`
    : options?.inlineName
      ? `inline; filename="${options.inlineName.replace(/"/g, "")}"`
      : undefined;

  const command = new GetObjectCommand({
    Bucket: getBucket(),
    Key: resolved,
    ...(disposition ? { ResponseContentDisposition: disposition } : {}),
    ...(options?.contentType ? { ResponseContentType: options.contentType } : {}),
  });
  return getSignedUrl(getS3Client(), command, { expiresIn });
}

export async function redirectUrlForStoredFile(
  inputPath: string,
  options?: { downloadName?: string; inlineName?: string; contentType?: string; expiresInSeconds?: number },
): Promise<string | null> {
  if (!usingRemoteStorage()) return null;
  const resolved = await resolveExistingKey(inputPath);
  if (!resolved) {
    throw new AppError(404, "File not found.");
  }
  // Longer TTL for video/PDF lessons so learners can watch long videos cleanly
  const isVideo = resolved.startsWith("courses/videos/") || resolved.startsWith("video/");
  const expiresInSeconds = options?.expiresInSeconds ?? (isVideo ? Math.max(env().storage.urlExpiresSeconds, 1800) : env().storage.urlExpiresSeconds);
  return signedGetUrl(resolved, { ...options, expiresInSeconds });
}

/**
 * Direct S3 upload helper for the migration script: uploads a known local file buffer/stream to a target S3 key.
 */
export async function uploadLocalFileDirectToS3(
  localFilePath: string,
  targetS3Key: string,
  contentType: string,
): Promise<{ sizeBytes: number }> {
  const safe = logicalKey(targetS3Key);
  const info = await stat(localFilePath);
  const stream = createReadStream(localFilePath);
  const upload = new Upload({
    client: getS3Client(),
    params: {
      Bucket: getBucket(),
      Key: safe,
      Body: stream,
      ContentType: contentType,
    },
    partSize: 5 * 1024 * 1024,
    queueSize: 3,
    leavePartsOnError: false,
  });
  await upload.done();
  return { sizeBytes: info.size };
}
