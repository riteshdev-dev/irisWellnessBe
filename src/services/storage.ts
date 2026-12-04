import { randomBytes } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, open, rm } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { AppError } from "../utils/AppError.js";
import {
  deleteKey,
  localPathForKey,
  logicalKey,
  putObject,
  readBytes,
  resolveExistingKey,
  usingRemoteStorage,
} from "./objectStore.js";

const publicDir: string = path.resolve("public");
export const coursePdfDir: string = path.join(publicDir, "course");
export const videoDir: string = path.join(publicDir, "video");
export const documentsDir: string = path.join(publicDir, "documents");
export const uploadsDir: string = path.resolve("uploads");
export const websiteDir: string = path.join(publicDir, "website");
export const privatePassportsDir: string = path.resolve("storage", "private", "passports");
export const publicUploadsDir: string = path.join(publicDir, "uploads");
export const signDir: string = path.join(publicDir, "sign");
export const tempUploadDir: string = path.resolve("storage", "tmp-uploads");
const identityPngMaxBytes = Number(process.env.PASSPORT_MAX_BYTES) || 5 * 1024 * 1024;

export interface UploadedFileInput {
  buffer?: Buffer;
  path?: string;
  mimetype: string;
  size: number;
  originalname?: string;
}

export function resolveLogoImagePath(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(publicDir, "logo.png"),
    path.resolve("public", "logo.png"),
    path.resolve(process.cwd(), "public", "logo.png"),
    path.resolve(process.cwd(), "spaTherapistBe", "public", "logo.png"),
    path.resolve(currentDir, "..", "..", "public", "logo.png"),
    path.resolve(currentDir, "..", "public", "logo.png"),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

export function resolveSignatureImagePath(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(signDir, "sign.png"),
    path.resolve("public", "sign", "sign.png"),
    path.resolve(process.cwd(), "public", "sign", "sign.png"),
    path.resolve(process.cwd(), "spaTherapistBe", "public", "sign", "sign.png"),
    path.resolve(currentDir, "..", "..", "public", "sign", "sign.png"),
    path.resolve(currentDir, "..", "public", "sign", "sign.png"),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

export const websiteFolders = [
  "banners",
  "services",
  "programs",
  "events",
  "blogs",
  "gallery",
  "testimonials",
  "branding",
] as const;

export function courseToCertificateSlug(courseTitle: string): string {
  const normalized = (courseTitle || "").normalize("NFKD").toLowerCase();
  let slug = normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug) {
    slug = "course";
  }
  if (slug.length > 60) {
    slug = slug.slice(0, 60).replace(/-+$/, "");
  }
  return slug;
}

const maxPdfBytes = Number(process.env.MAX_PDF_SIZE_BYTES) || 15 * 1024 * 1024; // 15MB
const maxVideoBytes = Number(process.env.MAX_VIDEO_SIZE_BYTES) || 80 * 1024 * 1024; // 80MB
const maxImageBytes = Number(process.env.MAX_IMAGE_SIZE_BYTES) || 2 * 1024 * 1024; // 2MB

const kinds = {
  image: {
    extensions: { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" },
    allowedExtensions: [".jpg", ".jpeg", ".png", ".webp"],
    maxBytes: maxImageBytes,
    maxMb: Math.round(maxImageBytes / (1024 * 1024)),
  },
  pdf: {
    extensions: { "application/pdf": "pdf" },
    allowedExtensions: [".pdf"],
    maxBytes: maxPdfBytes,
    maxMb: Math.round(maxPdfBytes / (1024 * 1024)),
  },
  video: {
    extensions: { "video/mp4": "mp4", "video/webm": "webm" },
    allowedExtensions: [".mp4", ".webm"],
    maxBytes: maxVideoBytes,
    maxMb: Math.round(maxVideoBytes / (1024 * 1024)),
  },
} as const;

export type StoredKind = keyof typeof kinds;

async function readMagicHeader(file: UploadedFileInput, length = 16): Promise<Buffer> {
  if (file.buffer) {
    return file.buffer.subarray(0, length);
  }
  if (file.path) {
    const handle = await open(file.path, "r");
    try {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buf, 0, length, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }
  return Buffer.alloc(0);
}

function toUploadBody(file: UploadedFileInput): Buffer | Readable {
  if (file.buffer) {
    return file.buffer;
  }
  if (file.path) {
    return createReadStream(file.path);
  }
  throw new AppError(400, "Choose a file to upload.");
}

export async function cleanupTempUpload(file?: UploadedFileInput | null): Promise<void> {
  if (file?.path) {
    await rm(file.path, { force: true }).catch(() => undefined);
  }
}

export function validateFileContent(kind: StoredKind, headerBuffer: Buffer): void {
  if (headerBuffer.length < 4) {
    throw new AppError(400, "The uploaded file is empty or corrupted.");
  }

  if (kind === "pdf") {
    const header = headerBuffer.subarray(0, 5).toString("ascii");
    if (!header.startsWith("%PDF")) {
      throw new AppError(400, "Invalid file content. The uploaded file is not a valid PDF document.");
    }
  } else if (kind === "video") {
    const isWebM =
      headerBuffer[0] === 0x1a &&
      headerBuffer[1] === 0x45 &&
      headerBuffer[2] === 0xdf &&
      headerBuffer[3] === 0xa3;
    const isMp4 = headerBuffer.length >= 8 && headerBuffer.subarray(4, 8).toString("ascii") === "ftyp";
    if (!isWebM && !isMp4) {
      throw new AppError(400, "Invalid file content. Only valid MP4 and WebM videos are supported.");
    }
  } else if (kind === "image") {
    const isPng =
      headerBuffer[0] === 0x89 &&
      headerBuffer[1] === 0x50 &&
      headerBuffer[2] === 0x4e &&
      headerBuffer[3] === 0x47;
    const isJpg = headerBuffer[0] === 0xff && headerBuffer[1] === 0xd8 && headerBuffer[2] === 0xff;
    const isWebp =
      headerBuffer.length >= 12 &&
      headerBuffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      headerBuffer.subarray(8, 12).toString("ascii") === "WEBP";
    if (!isPng && !isJpg && !isWebp) {
      throw new AppError(400, "Invalid file content. Only valid PNG, JPEG, and WebP images are supported.");
    }
  }
}

function isPngBuffer(buffer: Buffer): boolean {
  return Boolean(buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47);
}

function safeNumericUserId(userId: string): string {
  const safeUserId = String(userId).replace(/[^0-9]/g, "");
  if (!safeUserId) {
    throw new AppError(400, "Invalid user.");
  }
  return safeUserId;
}

export async function assertPngUpload(file: UploadedFileInput, label: string): Promise<void> {
  if (file.size > identityPngMaxBytes) {
    throw new AppError(400, `${label} must be 5 MB or smaller.`);
  }
  const origExt = path.extname(file.originalname || "").toLowerCase();
  if (origExt && origExt !== ".png") {
    throw new AppError(400, `${label} must be a PNG file.`);
  }
  if (file.mimetype && file.mimetype !== "image/png" && file.mimetype !== "application/octet-stream") {
    throw new AppError(400, `${label} must be a PNG file.`);
  }
  const header = await readMagicHeader(file, 16);
  if (!isPngBuffer(header)) {
    throw new AppError(400, `${label} must be a valid PNG image.`);
  }
}

export function sanitizeBaseFilename(originalname: string | undefined, defaultBase: string): string {
  let base = defaultBase;
  if (originalname && typeof originalname === "string") {
    const parsed = path.parse(originalname);
    if (parsed.name) {
      base = parsed.name;
    }
  }

  let sanitized = base.normalize("NFKD");
  sanitized = sanitized.replace(/[\/\\]/g, "");
  sanitized = sanitized.replace(/[^\w.-]+/g, "-");
  sanitized = sanitized.replace(/-+/g, "-");
  sanitized = sanitized.replace(/^[.-]+|[.-]+$/g, "");

  if (!sanitized) {
    sanitized = defaultBase;
  }

  if (sanitized.length > 80) {
    sanitized = sanitized.slice(0, 80).replace(/[.-]+$/, "");
  }

  return sanitized;
}

export async function saveUpload(kind: StoredKind, file: UploadedFileInput): Promise<string> {
  const allowed = kinds[kind];
  const extension = allowed.extensions[file.mimetype as keyof typeof allowed.extensions];
  if (!extension) {
    throw new AppError(
      400,
      `This file type is not allowed for ${kind}. Allowed extensions: ${allowed.allowedExtensions.join(", ")}`,
    );
  }

  if (file.originalname) {
    const origExt = path.extname(file.originalname).toLowerCase();
    if (origExt && !(allowed.allowedExtensions as readonly string[]).includes(origExt)) {
      throw new AppError(400, `Invalid file extension. Expected: ${allowed.allowedExtensions.join(", ")}`);
    }
  }

  if (file.size > allowed.maxBytes) {
    throw new AppError(400, `The file is too large. Maximum size for ${kind} is ${allowed.maxMb}MB.`);
  }

  const header = await readMagicHeader(file, 16);
  validateFileContent(kind, header);

  const uniqueSuffix = randomBytes(8).toString("hex");

  if (kind === "pdf") {
    const baseName = sanitizeBaseFilename(file.originalname, "course-document");
    const key = `courses/documents/${baseName}-${uniqueSuffix}.pdf`;
    await putObject(key, toUploadBody(file), "application/pdf");
    return key;
  }

  if (kind === "video") {
    const baseName = sanitizeBaseFilename(file.originalname, "course-video");
    const key = `courses/videos/${baseName}-${uniqueSuffix}.${extension}`;
    await putObject(key, toUploadBody(file), file.mimetype);
    return key;
  }

  const baseName = sanitizeBaseFilename(file.originalname, "course-thumbnail");
  const key = `courses/thumbnails/${baseName}-${uniqueSuffix}.${extension}`;
  await putObject(key, toUploadBody(file), file.mimetype);
  return key;
}

export async function saveProfilePhotoPng(userId: string, file: UploadedFileInput): Promise<string> {
  await assertPngUpload(file, "Profile photo");
  const id = safeNumericUserId(userId);
  const key = `users/profile-photos/${id}/profile-photo-${randomBytes(8).toString("hex")}.png`;
  await putObject(key, toUploadBody(file), "image/png");
  return key;
}

export async function ensureWebsiteFolders(): Promise<void> {
  if (usingRemoteStorage()) return;
  for (const folder of websiteFolders) {
    await mkdir(path.join(websiteDir, folder), { recursive: true });
  }
}

export async function saveWebsiteImage(folder: string, file: UploadedFileInput): Promise<string> {
  if (!websiteFolders.includes(folder as (typeof websiteFolders)[number])) {
    throw new AppError(400, "Invalid website media folder.");
  }
  const allowed = kinds.image;
  const extension = allowed.extensions[file.mimetype as keyof typeof allowed.extensions];
  if (!extension) {
    throw new AppError(
      400,
      `This file type is not allowed. Allowed extensions: ${allowed.allowedExtensions.join(", ")}`,
    );
  }
  if (file.originalname) {
    const origExt = path.extname(file.originalname).toLowerCase();
    if (origExt && !(allowed.allowedExtensions as readonly string[]).includes(origExt)) {
      throw new AppError(400, `Invalid file extension. Expected: ${allowed.allowedExtensions.join(", ")}`);
    }
  }
  if (file.size > allowed.maxBytes) {
    throw new AppError(400, `The file is too large. Maximum size is ${allowed.maxMb}MB.`);
  }
  const header = await readMagicHeader(file, 16);
  validateFileContent("image", header);

  const baseName = sanitizeBaseFilename(file.originalname, "website-image");
  const uniqueName = `${baseName}-${randomBytes(8).toString("hex")}.${extension}`;
  const key = `website/${folder}/${uniqueName}`;
  await putObject(key, toUploadBody(file), file.mimetype);
  return `/${key}`;
}

export function resolveStoredFile(inputPath: string): string {
  return localPathForKey(inputPath);
}

export async function resolveExistingStoredFilePath(inputPath: string): Promise<string> {
  const existingKey = await resolveExistingKey(inputPath);
  if (!existingKey) {
    throw new AppError(404, "File not found.");
  }
  return localPathForKey(existingKey);
}

export async function savePassportDocument(
  userId: string,
  file: UploadedFileInput,
): Promise<{ relativePath: string; mimeType: string; size: number; originalFilename: string }> {
  await assertPngUpload(file, "Passport photo");
  const safeUserId = safeNumericUserId(userId);
  const key = `users/passports/${safeUserId}/passport-photo-${randomBytes(8).toString("hex")}.png`;
  await putObject(key, toUploadBody(file), "image/png");
  return {
    relativePath: key,
    mimeType: "image/png",
    size: file.size,
    originalFilename: "passport-photo.png",
  };
}

function passportKey(relativePath: string): string {
  const clean = relativePath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!clean || clean.includes("..") || clean.includes("\0")) {
    throw new AppError(400, "Invalid file path.");
  }
  if (clean.startsWith("users/passports/")) {
    return logicalKey(clean);
  }
  if (clean.startsWith("passports/")) {
    return logicalKey(clean);
  }
  const parts = clean.split("/").filter(Boolean);
  if (parts.length !== 2 || parts.some((part) => part === "." || part === "..")) {
    throw new AppError(400, "Invalid file path.");
  }
  return logicalKey(`passports/${clean}`);
}

export async function readPassportFile(relativePath: string): Promise<Buffer> {
  try {
    return await readBytes(passportKey(relativePath));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(404, "Passport document not found.");
  }
}

export async function deletePassportFile(relativePath: string | null | undefined): Promise<void> {
  if (!relativePath) return;
  try {
    await deleteKey(passportKey(relativePath));
  } catch {
    // ignore missing files
  }
}

export async function readStoredFile(filename: string): Promise<Buffer> {
  return readBytes(logicalKey(filename));
}

export async function deleteStoredFile(filename: string | null | undefined): Promise<void> {
  if (!filename || typeof filename !== "string") {
    return;
  }

  try {
    await deleteKey(logicalKey(filename));
  } catch {
    // Quietly ignore if already removed or missing
  }
}

export function mediaType(filename: string): string {
  const lower = filename.split("?")[0].split("#")[0].toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mp4")) return "video/mp4";
  return "application/octet-stream";
}
