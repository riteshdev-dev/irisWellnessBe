import pool from "../config/database.js";
import { listUsersMissingPassport } from "../models/user.model.js";

const rows = await listUsersMissingPassport();
console.log(`Users without passport number or document: ${rows.length}`);
for (const row of rows) {
  console.log(`- ${row.id} ${row.email} ${row.name}`);
}
await pool.end();
