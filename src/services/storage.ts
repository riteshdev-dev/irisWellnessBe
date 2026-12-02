import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError } from "../utils/AppError.js";
import { deleteKey, existsKey, logicalKey, putBytes, readBytes, usingRemoteStorage } from "./objectStore.js";

const publicDir: string = path.resolve("public");
export const coursePdfDir: string = path.join(publicDir, "course");
export const videoDir: string = path.join(publicDir, "video");
export const documentsDir: string = path.join(publicDir, "documents");
export const uploadsDir: string = path.resolve("uploads");
export const websiteDir: string = path.join(publicDir, "website");
export const privatePassportsDir: string = path.resolve("storage", "private", "passports");
export const publicUploadsDir: string = path.join(publicDir, "uploads");
export const signDir: string = path.join(publicDir, "sign");
const identityPngMaxBytes = Number(process.env.PASSPORT_MAX_BYTES) || 5 * 1024 * 1024;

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

const websiteFolders = ["banners", "services", "programs", "events", "blogs", "gallery", "testimonials", "branding"] as const;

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

export function validateFileContent(kind: StoredKind, buffer: Buffer): void {
  if (buffer.length < 4) {
    throw new AppError(400, "The uploaded file is empty or corrupted.");
  }

  if (kind === "pdf") {
    const header = buffer.subarray(0, 5).toString("ascii");
    if (!header.startsWith("%PDF")) {
      throw new AppError(400, "Invalid file content. The uploaded file is not a valid PDF document.");
    }
  } else if (kind === "video") {
    const isWebM = buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
    const isMp4 = buffer.length >= 8 && buffer.subarray(4, 8).toString("ascii") === "ftyp";
    if (!isWebM && !isMp4) {
      throw new AppError(400, "Invalid file content. Only valid MP4 and WebM videos are supported.");
    }
  } else if (kind === "image") {
    const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP";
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

export function assertPngUpload(
  file: { buffer: Buffer; mimetype: string; size: number; originalname?: string },
  label: string,
): void {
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
  if (!isPngBuffer(file.buffer)) {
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

  // Normalize Unicode
  let sanitized = base.normalize("NFKD");
  // Remove any path separators / backslashes / null bytes
  sanitized = sanitized.replace(/[\/\\]/g, "");
  // Replace spaces and special characters with hyphen
  sanitized = sanitized.replace(/[^\w.-]+/g, "-");
  // Collapse multiple hyphens
  sanitized = sanitized.replace(/-+/g, "-");
  // Remove leading and trailing hyphens/dots
  sanitized = sanitized.replace(/^[.-]+|[.-]+$/g, "");

  if (!sanitized) {
    sanitized = defaultBase;
  }

  // Truncate to maximum 80 characters so filename + counter + ext easily fits in VARCHAR(160)
  if (sanitized.length > 80) {
    sanitized = sanitized.slice(0, 80).replace(/[.-]+$/, "");
  }

  return sanitized;
}

async function uniqueObjectName(prefix: string, baseName: string, ext: string): Promise<string> {
  const extension = ext.startsWith(".") ? ext : `.${ext}`;
  let candidate = `${baseName}${extension}`;
  let counter = 1;
  while (await existsKey(`${prefix}/${candidate}`)) {
    candidate = `${baseName}-${counter}${extension}`;
    counter += 1;
  }
  return candidate;
}

export async function saveUpload(
  kind: StoredKind,
  file: { buffer: Buffer; mimetype: string; size: number; originalname?: string },
): Promise<string> {
  const allowed = kinds[kind];
  const extension = allowed.extensions[file.mimetype as keyof typeof allowed.extensions];
  if (!extension) {
    throw new AppError(400, `This file type is not allowed for ${kind}. Allowed extensions: ${allowed.allowedExtensions.join(", ")}`);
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

  // Validate actual content signatures
  validateFileContent(kind, file.buffer);

  if (kind === "pdf") {
    const baseName = sanitizeBaseFilename(file.originalname, "course-document");
    const uniqueFilename = await uniqueObjectName("course", baseName, "pdf");
    await putBytes(`course/${uniqueFilename}`, file.buffer, "application/pdf");
    return `/course/${uniqueFilename}`;
  }

  if (kind === "video") {
    const baseName = sanitizeBaseFilename(file.originalname, "course-video");
    const uniqueFilename = await uniqueObjectName("video", baseName, extension);
    await putBytes(`video/${uniqueFilename}`, file.buffer, file.mimetype);
    return `/video/${uniqueFilename}`;
  }

  const filename = `${kind}-${randomBytes(16).toString("hex")}.${extension}`;
  await putBytes(`legacy-uploads/${filename}`, file.buffer, file.mimetype);
  return filename;
}

export async function saveProfilePhotoPng(
  userId: string,
  file: { buffer: Buffer; mimetype: string; size: number; originalname?: string },
): Promise<string> {
  assertPngUpload(file, "Profile photo");
  const id = safeNumericUserId(userId);
  const key = `uploads/${id}/profile-photo.png`;
  await putBytes(key, file.buffer, "image/png");
  return key;
}

export async function ensureWebsiteFolders(): Promise<void> {
  if (usingRemoteStorage()) return;
  for (const folder of websiteFolders) {
    await mkdir(path.join(websiteDir, folder), { recursive: true });
  }
}

export async function saveWebsiteImage(
  folder: string,
  file: { buffer: Buffer; mimetype: string; size: number; originalname?: string },
): Promise<string> {
  if (!websiteFolders.includes(folder as (typeof websiteFolders)[number])) {
    throw new AppError(400, "Invalid website media folder.");
  }
  const allowed = kinds.image;
  const extension = allowed.extensions[file.mimetype as keyof typeof allowed.extensions];
  if (!extension) {
    throw new AppError(400, `This file type is not allowed. Allowed extensions: ${allowed.allowedExtensions.join(", ")}`);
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
  validateFileContent("image", file.buffer);

  const baseName = sanitizeBaseFilename(file.originalname, "website-image");
  const uniqueName = `${baseName}-${randomBytes(8).toString("hex")}.${extension}`;
  const key = `website/${folder}/${uniqueName}`;
  await putBytes(key, file.buffer, file.mimetype);
  return `/${key}`;
}

export function resolveStoredFile(inputPath: string): string {
  if (!inputPath || typeof inputPath !== "string") {
    throw new AppError(404, "File not found.");
  }

  let decoded = inputPath;
  try {
    decoded = decodeURIComponent(inputPath);
  } catch {
    // Malformed URI, keep as is
  }

  const normalized = decoded.replace(/\\/g, "/").trim();
  if (normalized.includes("..") || normalized.includes("\0")) {
    throw new AppError(400, "Invalid file path.");
  }

  const clean = normalized.replace(/^\/+/, "").split("?")[0].split("#")[0];

  const contained = (root: string, relative: string) => {
    const target = path.resolve(root, relative);
    const comparison = path.relative(root, target);
    if (comparison.startsWith("..") || path.isAbsolute(comparison)) {
      throw new AppError(403, "Access denied.");
    }
    return target;
  };

  if (clean.startsWith("uploads/")) {
    return contained(publicUploadsDir, clean.slice("uploads/".length));
  }

  if (clean.startsWith("course/")) {
    return contained(coursePdfDir, clean.slice("course/".length));
  }

  if (clean.startsWith("video/")) {
    return contained(videoDir, clean.slice("video/".length));
  }

  if (clean.startsWith("website/")) {
    return contained(websiteDir, clean.slice("website/".length));
  }

  if (clean.startsWith("documents/")) {
    return contained(documentsDir, clean.slice("documents/".length));
  }

  // Legacy or image file: check uploadsDir first
  const legacy = contained(uploadsDir, clean);
  return legacy;
}

export async function savePassportDocument(
  userId: string,
  file: { buffer: Buffer; mimetype: string; size: number; originalname?: string },
): Promise<{ relativePath: string; mimeType: string; size: number; originalFilename: string }> {
  assertPngUpload(file, "Passport photo");
  const safeUserId = safeNumericUserId(userId);
  const relativePath = `${safeUserId}/passport-photo.png`;
  await putBytes(`passports/${relativePath}`, file.buffer, "image/png");
  return {
    relativePath,
    mimeType: "image/png",
    size: file.size,
    originalFilename: "passport-photo.png",
  };
}

function passportKey(relativePath: string): string {
  if (!relativePath || relativePath.includes("..") || relativePath.includes("\0") || relativePath.includes("/")) {
    const parts = relativePath.split("/").filter(Boolean);
    if (parts.length !== 2 || parts.some((part) => part === "." || part === "..")) {
      throw new AppError(400, "Invalid file path.");
    }
  }
  return logicalKey(`passports/${relativePath.replace(/^\/+/, "")}`);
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
