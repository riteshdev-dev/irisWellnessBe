import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import pool from "../config/database.js";
import { findCertificate } from "../models/records.model.js";
import { certificatePdf } from "../services/portal.service.js";

async function refreshPdfs() {
  console.log("Refreshing active certificate PDFs with IRISH prefix and Dr. Vishnukant Sharma signatory...");
  const certsResult = await pool.query("SELECT id FROM certificates ORDER BY id ASC");
  const certs = certsResult.rows;

  for (const row of certs) {
    const cert = await findCertificate(row.id);
    if (!cert) continue;

    const pdfBuffer = await certificatePdf({
      certificate_code: cert.certificate_code,
      therapist_name: cert.therapist_name,
      course_title: cert.course_title,
      issued_at: cert.issued_at,
    });

    const targetPath = path.resolve("public", String(cert.pdf_path).replace(/^\/+/, ""));
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, pdfBuffer);
    console.log(`Updated PDF for cert ID ${cert.id} (${cert.certificate_code}) at ${cert.pdf_path}`);
  }

  console.log("All stored certificate PDFs successfully updated.");
}

refreshPdfs()
  .catch((err) => {
    console.error("Failed to refresh PDFs:", err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
