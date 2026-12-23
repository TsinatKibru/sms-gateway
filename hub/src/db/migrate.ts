import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPool } from "./pool";

async function main() {
  const schemaPath = join(process.cwd(), "src", "db", "schema.sql");
  const sql = readFileSync(schemaPath, "utf8");
  const pool = getPool();
  try {
    await pool.query(sql);
    console.log("Database schema migrated successfully.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
