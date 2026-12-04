import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import pool from "../config/database.js";
import { env } from "../config/env.js";
import { getS3Client, legacyToStructuredS3Key, localPathForKey, logicalKey } from "../services/objectStore.js";
import { mediaType } from "../services/storage.js";

interface MigrationStats {
  scanned: number;
  uploaded: number;
  skippedDuplicate: number;
  dbUpdated: number;
  missingLocal: number;
  errors: Array<{ context: string; message: string }>;
}

const args = new Set(process.argv.slice(2));
const isExecute = args.has("--execute");
const isDryRun = args.has("--dry-run") || !isExecute;

const bucket = env().storage.s3Bucket;
const region = env().storage.awsRegion;
let s3Reachable = Boolean(bucket);

async function headS3(key: string): Promise<{ exists: boolean; contentLength?: number }> {
  if (!bucket || !s3Reachable) return { exists: false };
  try {
    const res = await getS3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { exists: true, contentLength: res.ContentLength };
  } catch (err: unknown) {
    const code = (err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } }) ?? {};
    if (code.name === "NotFound" || code.name === "NoSuchKey" || code.Code === "NoSuchKey" || code.$metadata?.httpStatusCode === 404) {
      return { exists: false };
    }
    if (isDryRun) {
      s3Reachable = false;
      console.warn(`[NOTE] S3 duplicate check disabled for remaining dry-run items (${code.name || "credentials/network unavailable locally"}).`);
      return { exists: false };
    }
    throw err;
  }
}

async function uploadAndVerify(
  localFilePath: string,
  targetS3Key: string,
  contentType: string,
  stats: MigrationStats,
  context: string,
): Promise<boolean> {
  const localStat = await stat(localFilePath).catch(() => null);
  if (!localStat || !localStat.isFile()) {
    stats.missingLocal += 1;
    console.warn(`[MISSING LOCAL] ${context}: local file not found at ${localFilePath}`);
    return false;
  }

  if (isDryRun) {
    const existing = await headS3(targetS3Key);
    if (existing.exists && existing.contentLength === localStat.size) {
      stats.skippedDuplicate += 1;
      console.log(`[DRY-RUN SKIP] ${context}: ${targetS3Key} already in S3 (${localStat.size} bytes)`);
      return true;
    }
    stats.uploaded += 1;
    console.log(`[DRY-RUN UPLOAD] ${context}: ${localFilePath} -> s3://${bucket || "<AWS_S3_BUCKET>"}/${targetS3Key} (${localStat.size} bytes, ${contentType})`);
    return true;
  }

  const existing = await headS3(targetS3Key);
  if (existing.exists && existing.contentLength === localStat.size) {
    stats.skippedDuplicate += 1;
    console.log(`[SKIP] ${context}: s3://${bucket}/${targetS3Key} already exists with matching size (${localStat.size} bytes)`);
    return true;
  }

  const upload = new Upload({
    client: getS3Client(),
    params: {
      Bucket: bucket,
      Key: targetS3Key,
      Body: createReadStream(localFilePath),
      ContentType: contentType,
    },
    partSize: 5 * 1024 * 1024,
    queueSize: 3,
    leavePartsOnError: false,
  });
  await upload.done();

  const verified = await headS3(targetS3Key);
  if (!verified.exists || verified.contentLength !== localStat.size) {
    throw new Error(`Upload verification failed for ${targetS3Key}: expected ${localStat.size} bytes, got ${verified.contentLength ?? "missing"}`);
  }

  stats.uploaded += 1;
  console.log(`[UPLOADED] ${context}: s3://${bucket}/${targetS3Key} (${localStat.size} bytes verified)`);
  return true;
}

async function resolveLocalCandidate(storedPath: string): Promise<string | null> {
  const normalized = storedPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  const candidates = [
    normalized,
    legacyToStructuredS3Key(normalized),
    ...(!normalized.startsWith("passports/") && !normalized.startsWith("users/passports/") && normalized.split("/").length === 2
      ? [`passports/${normalized}`]
      : []),
  ];

  for (const candidate of candidates) {
    try {
      const disk = localPathForKey(candidate);
      const info = await stat(disk).catch(() => null);
      if (info?.isFile()) return disk;
    } catch {
      // ignore invalid candidate
    }
  }
  return null;
}

async function walkFiles(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name === ".gitkeep") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

async function migrate(): Promise<void> {
  console.log("=== IRISH Wellness S3 File Migration ===");
  console.log(`Mode: ${isDryRun ? "DRY-RUN (no S3 uploads or DB changes)" : "EXECUTE"}`);
  console.log(`Region: ${region} | Bucket: ${bucket || "(not set)"}`);

  if (!isDryRun && !bucket) {
    throw new Error("AWS_S3_BUCKET must be set when running with --execute.");
  }

  const stats: MigrationStats = {
    scanned: 0,
    uploaded: 0,
    skippedDuplicate: 0,
    dbUpdated: 0,
    missingLocal: 0,
    errors: [],
  };
  const handledLocalFiles = new Set<string>();

  async function processDbRecord(
    context: string,
    storedValue: string,
    targetKeyOverride: string | null,
    updateSql: (newDbValue: string) => Promise<void>,
    keepOriginalDbFormat = false,
  ) {
    stats.scanned += 1;
    try {
      const normalized = storedValue.trim();
      const targetS3Key = targetKeyOverride ?? legacyToStructuredS3Key(normalized);
      const localFile = await resolveLocalCandidate(normalized);
      if (!localFile) {
        // Also check if already uploaded to targetS3Key (e.g. previously migrated)
        if (s3Reachable) {
          const already = await headS3(targetS3Key);
          if (already.exists) {
            stats.skippedDuplicate += 1;
            console.log(`[ALREADY IN S3] ${context}: ${targetS3Key}`);
            return;
          }
        }
        stats.missingLocal += 1;
        console.warn(`[MISSING LOCAL] ${context}: value="${storedValue}"`);
        return;
      }

      handledLocalFiles.add(path.resolve(localFile));
      const ok = await uploadAndVerify(localFile, targetS3Key, mediaType(localFile), stats, context);
      if (!ok) return;

      const nextDbValue = keepOriginalDbFormat ? normalized : targetS3Key;
      if (normalized !== nextDbValue) {
        if (isDryRun) {
          console.log(`[DRY-RUN DB] ${context}: "${normalized}" -> "${nextDbValue}"`);
          stats.dbUpdated += 1;
        } else {
          await updateSql(nextDbValue);
          stats.dbUpdated += 1;
          console.log(`[DB UPDATED] ${context}: "${normalized}" -> "${nextDbValue}"`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stats.errors.push({ context, message: msg });
      console.error(`[ERROR] ${context}: ${msg}`);
    }
  }

  // 1. User profile photos & passports
  const usersRes = await pool.query<{
    id: string;
    profile_photo: string | null;
    passport_storage_path: string | null;
  }>("SELECT id::text AS id, profile_photo, passport_storage_path FROM users ORDER BY id ASC");

  for (const user of usersRes.rows) {
    if (user.profile_photo) {
      const clean = user.profile_photo.split("?")[0].replace(/^\/+/, "");
      const targetKey = clean.startsWith("users/profile-photos/")
        ? clean
        : clean.startsWith("uploads/")
          ? `users/profile-photos/${clean.slice("uploads/".length)}`
          : `users/profile-photos/${user.id}/${path.posix.basename(clean)}`;
      await processDbRecord(`users[${user.id}].profile_photo`, clean, targetKey, async (nextVal) => {
        await pool.query("UPDATE users SET profile_photo = $1 WHERE id = $2", [nextVal, user.id]);
      });
    }
    if (user.passport_storage_path) {
      const cleanPassport = user.passport_storage_path.replace(/\\/g, "/").replace(/^\/+/, "").trim();
      const passportRaw =
        cleanPassport.startsWith("passports/") || cleanPassport.startsWith("users/passports/")
          ? cleanPassport
          : `passports/${cleanPassport}`;
      const localFile = await resolveLocalCandidate(passportRaw);
      const targetKey = legacyToStructuredS3Key(passportRaw);
      if (localFile || !cleanPassport.startsWith("users/passports/")) {
        await processDbRecord(`users[${user.id}].passport_storage_path`, passportRaw, targetKey, async (nextVal) => {
          await pool.query("UPDATE users SET passport_storage_path = $1 WHERE id = $2", [nextVal, user.id]);
        });
      }
    }
  }

  // 2. Course thumbnails
  const coursesRes = await pool.query<{ id: string; thumbnail: string | null }>(
    "SELECT id::text AS id, thumbnail FROM courses WHERE thumbnail IS NOT NULL AND thumbnail <> '' ORDER BY id ASC",
  );
  for (const course of coursesRes.rows) {
    await processDbRecord(`courses[${course.id}].thumbnail`, course.thumbnail!, null, async (nextVal) => {
      await pool.query("UPDATE courses SET thumbnail = $1 WHERE id = $2", [nextVal, course.id]);
    });
  }

  // 3. Lesson videos & PDFs
  const lessonsRes = await pool.query<{ id: string; kind: string; media_file: string | null }>(
    "SELECT id::text AS id, kind, media_file FROM lessons WHERE media_file IS NOT NULL AND media_file <> '' ORDER BY id ASC",
  );
  for (const lesson of lessonsRes.rows) {
    await processDbRecord(`lessons[${lesson.id}].media_file`, lesson.media_file!, null, async (nextVal) => {
      await pool.query("UPDATE lessons SET media_file = $1 WHERE id = $2", [nextVal, lesson.id]);
    });
  }

  // 4. Certificates & audit logs
  const certsRes = await pool.query<{ id: string; pdf_path: string | null }>(
    "SELECT id::text AS id, pdf_path FROM certificates WHERE pdf_path IS NOT NULL AND pdf_path <> '' ORDER BY id ASC",
  );
  for (const cert of certsRes.rows) {
    await processDbRecord(`certificates[${cert.id}].pdf_path`, cert.pdf_path!, null, async (nextVal) => {
      await pool.query("UPDATE certificates SET pdf_path = $1 WHERE id = $2", [nextVal, cert.id]);
    });
  }

  const auditRes = await pool.query<{ id: string; previous_pdf_path: string | null; new_pdf_path: string | null }>(
    "SELECT id::text AS id, previous_pdf_path, new_pdf_path FROM certificate_audit_logs ORDER BY id ASC",
  );
  for (const log of auditRes.rows) {
    if (log.previous_pdf_path) {
      await processDbRecord(
        `certificate_audit_logs[${log.id}].previous_pdf_path`,
        log.previous_pdf_path,
        null,
        async (nextVal) => {
          await pool.query("UPDATE certificate_audit_logs SET previous_pdf_path = $1 WHERE id = $2", [nextVal, log.id]);
        },
      );
    }
    if (log.new_pdf_path) {
      await processDbRecord(
        `certificate_audit_logs[${log.id}].new_pdf_path`,
        log.new_pdf_path,
        null,
        async (nextVal) => {
          await pool.query("UPDATE certificate_audit_logs SET new_pdf_path = $1 WHERE id = $2", [nextVal, log.id]);
        },
      );
    }
  }

  // 5. Website media (keep /website/... DB paths intact; S3 key is website/...)
  const mediaRes = await pool.query<{ id: string; path: string }>(
    "SELECT id::text AS id, path FROM website_media ORDER BY id ASC",
  );
  for (const row of mediaRes.rows) {
    const targetKey = logicalKey(row.path);
    await processDbRecord(
      `website_media[${row.id}]`,
      row.path,
      targetKey,
      async () => undefined,
      true,
    );
  }

  // 6. Sweep any remaining local uploaded files (excluding static assets like logo.png & sign/)
  const sweepRoots: Array<{ dir: string; keyFn: (rel: string) => string }> = [
    { dir: path.resolve("public", "uploads"), keyFn: (rel) => `users/profile-photos/${rel}` },
    { dir: path.resolve("storage", "private", "passports"), keyFn: (rel) => `users/passports/${rel}` },
    { dir: path.resolve("public", "course"), keyFn: (rel) => `courses/documents/${rel}` },
    { dir: path.resolve("public", "video"), keyFn: (rel) => `courses/videos/${rel}` },
    { dir: path.resolve("public", "documents"), keyFn: (rel) => `certificates/${rel}` },
    { dir: path.resolve("public", "website"), keyFn: (rel) => `website/${rel}` },
    {
      dir: path.resolve("uploads"),
      keyFn: (rel) =>
        rel.startsWith("thumbnails/")
          ? `courses/${rel}`
          : rel.toLowerCase().endsWith(".pdf")
            ? `courses/documents/${rel}`
            : `courses/thumbnails/${rel}`,
    },
  ];

  for (const root of sweepRoots) {
    const files = await walkFiles(root.dir);
    for (const fullPath of files) {
      if (handledLocalFiles.has(path.resolve(fullPath))) continue;
      stats.scanned += 1;
      const rel = path.relative(root.dir, fullPath).replace(/\\/g, "/");
      const s3Key = root.keyFn(rel);
      try {
        await uploadAndVerify(fullPath, s3Key, mediaType(fullPath), stats, `unreferenced:${rel}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        stats.errors.push({ context: `unreferenced:${rel}`, message: msg });
        console.error(`[ERROR] unreferenced:${rel}: ${msg}`);
      }
    }
  }

  console.log("\n=== Migration Summary ===");
  console.log(`Scanned records/files : ${stats.scanned}`);
  console.log(`${isDryRun ? "Would upload" : "Uploaded & verified"}   : ${stats.uploaded}`);
  console.log(`Skipped (duplicate)   : ${stats.skippedDuplicate}`);
  console.log(`${isDryRun ? "Would update DB" : "Updated DB rows"}       : ${stats.dbUpdated}`);
  console.log(`Missing local files   : ${stats.missingLocal}`);
  console.log(`Errors                : ${stats.errors.length}`);

  if (stats.errors.length > 0) {
    console.error("Failed items:", stats.errors);
    process.exitCode = 1;
  }
}

migrate()
  .catch((err) => {
    console.error("Migration script failed:", err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
