import pool from "../config/database.js";
import * as catalog from "../models/catalog.model.js";
import * as learning from "../models/learning.model.js";
import { issueCertificateIfEligible } from "../services/portal.service.js";

const apply = process.argv.includes("--apply");

async function run() {
  const rows = await learning.listCompletedEnrollmentsWithoutCertificates();
  console.log(`Enrollments needing progress and/or certificate reconciliation: ${rows.length}`);
  for (const row of rows) {
    console.log(
      `- enrollment ${row.enrollment_id} user ${row.user_id} course ${row.course_title} ` +
        `(status=${row.status}, progress=${row.progress_percent}%, ` +
        `lessons=${row.completed_lessons}/${row.required_lessons})`,
    );
  }
  if (!apply) {
    console.log("Dry run only. No enrollment or certificate rows were changed.");
    console.log("Pass --apply to recalculate progress and issue missing certificates idempotently.");
    return;
  }
  for (const row of rows) {
    await catalog.recalculateCourseProgress(String(row.course_id));
    const cert = await issueCertificateIfEligible(String(row.user_id), String(row.enrollment_id));
    console.log(
      cert?.id
        ? `Issued/kept certificate ${cert.certificate_code} for enrollment ${row.enrollment_id}`
        : `Skipped enrollment ${row.enrollment_id}`,
    );
  }
}

try {
  await run();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
