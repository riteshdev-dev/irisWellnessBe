import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { AppError } from "../utils/AppError.js";

const publicDir = path.resolve("public");
const legacyUploadsDir = path.resolve("uploads");
const passportsDir = path.resolve("storage", "private", "passports");

let client: S3Client | undefined;

export function usingRemoteStorage(): boolean {
  return Boolean(process.env.S3_PRIVATE_BUCKET?.trim() && process.env.S3_PUBLIC_BUCKET?.trim());
}

function region(): string {
  return process.env.AWS_REGION?.trim() || "ap-south-1";
}

function s3(): S3Client {
  client ??= new S3Client({ region: region() });
  return client;
}

function bucketFor(key: string): string {
  const name = key.startsWith("website/")
    ? process.env.S3_PUBLIC_BUCKET?.trim()
    : process.env.S3_PRIVATE_BUCKET?.trim();
  if (!name) {
    throw new AppError(500, "Object storage is not configured.");
  }
  return name;
}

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

  const known = ["website/", "course/", "video/", "documents/", "uploads/", "passports/", "legacy-uploads/"];
  if (known.some((prefix) => clean.startsWith(prefix))) {
    return clean;
  }

  if (!clean.includes("/")) {
    return `legacy-uploads/${clean}`;
  }

  throw new AppError(400, "Invalid file path.");
}

function localPath(key: string): string {
  const safe = logicalKey(key);
  let root: string;
  let relative: string;

  if (safe.startsWith("passports/")) {
    root = passportsDir;
    relative = safe.slice("passports/".length);
  } else if (safe.startsWith("legacy-uploads/")) {
    root = legacyUploadsDir;
    relative = safe.slice("legacy-uploads/".length);
  } else if (safe.startsWith("uploads/")) {
    root = path.join(publicDir, "uploads");
    relative = safe.slice("uploads/".length);
  } else if (safe.startsWith("website/")) {
    root = path.join(publicDir, "website");
    relative = safe.slice("website/".length);
  } else if (safe.startsWith("course/")) {
    root = path.join(publicDir, "course");
    relative = safe.slice("course/".length);
  } else if (safe.startsWith("video/")) {
    root = path.join(publicDir, "video");
    relative = safe.slice("video/".length);
  } else if (safe.startsWith("documents/")) {
    root = path.join(publicDir, "documents");
    relative = safe.slice("documents/".length);
  } else {
    throw new AppError(400, "Invalid file path.");
  }

  const target = path.resolve(root, relative);
  const comparison = path.relative(root, target);
  if (comparison.startsWith("..") || path.isAbsolute(comparison)) {
    throw new AppError(403, "Access denied.");
  }
  return target;
}

export async function putBytes(key: string, body: Buffer, contentType: string): Promise<void> {
  const safe = logicalKey(key);
  if (usingRemoteStorage()) {
    await s3().send(
      new PutObjectCommand({
        Bucket: bucketFor(safe),
        Key: safe,
        Body: body,
        ContentType: contentType,
      }),
    );
    return;
  }

  const filePath = localPath(safe);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, body);
}

export async function readBytes(key: string): Promise<Buffer> {
  const safe = logicalKey(key);
  if (usingRemoteStorage()) {
    try {
      const result = await s3().send(
        new GetObjectCommand({
          Bucket: bucketFor(safe),
          Key: safe,
        }),
      );
      if (!result.Body) {
        throw new AppError(404, "File not found.");
      }
      return Buffer.from(await result.Body.transformToByteArray());
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(404, "File not found.");
    }
  }

  try {
    return await readFile(localPath(safe));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(404, "File not found.");
  }
}

export async function existsKey(key: string): Promise<boolean> {
  const safe = logicalKey(key);
  if (usingRemoteStorage()) {
    try {
      await s3().send(new HeadObjectCommand({ Bucket: bucketFor(safe), Key: safe }));
      return true;
    } catch {
      return false;
    }
  }

  try {
    await access(localPath(safe));
    return true;
  } catch {
    return false;
  }
}

export async function deleteKey(key: string): Promise<void> {
  const safe = logicalKey(key);
  if (usingRemoteStorage()) {
    await s3().send(new DeleteObjectCommand({ Bucket: bucketFor(safe), Key: safe }));
    return;
  }

  await rm(localPath(safe), { force: true });
}

export function publicUrlForKey(key: string): string | null {
  const safe = logicalKey(key);
  const base = process.env.MEDIA_PUBLIC_BASE_URL?.trim().replace(/\/$/, "");
  if (base) {
    return `${base}/${safe}`;
  }
  if (!usingRemoteStorage() || !safe.startsWith("website/")) {
    return null;
  }
  const bucket = process.env.S3_PUBLIC_BUCKET?.trim();
  if (!bucket) return null;
  return `https://${bucket}.s3.${region()}.amazonaws.com/${safe}`;
}

export async function signedGetUrl(key: string, downloadName?: string): Promise<string> {
  const safe = logicalKey(key);
  if (!usingRemoteStorage()) {
    throw new AppError(500, "Object storage is not configured.");
  }

  const expiresIn = Number(process.env.S3_URL_EXPIRES_SECONDS) || 300;
  const command = new GetObjectCommand({
    Bucket: bucketFor(safe),
    Key: safe,
    ...(downloadName
      ? { ResponseContentDisposition: `attachment; filename="${downloadName.replace(/"/g, "")}"` }
      : {}),
  });
  return getSignedUrl(s3(), command, { expiresIn });
}

export async function redirectUrlForStoredFile(inputPath: string): Promise<string | null> {
  if (!usingRemoteStorage()) return null;
  const key = logicalKey(inputPath);
  if (!(await existsKey(key))) {
    throw new AppError(404, "File not found.");
  }
  if (key.startsWith("website/")) {
    const url = publicUrlForKey(key);
    if (!url) throw new AppError(404, "File not found.");
    return url;
  }
  return signedGetUrl(key);
}
