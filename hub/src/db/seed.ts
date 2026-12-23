import { getPool } from "./pool";
import { generateToken } from "../lib/crypto";

async function main() {
  const pool = getPool();
  try {
    const projectToken = generateToken("sms_live");
    const deviceToken = generateToken("dev_tok");

    const projectRes = await pool.query(
      `INSERT INTO projects (name, api_key_hash, api_key_prefix, daily_quota)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name`,
      ["Demo Project", projectToken.hash, projectToken.displayPrefix, 1000]
    );

    const deviceRes = await pool.query(
      `INSERT INTO devices (name, device_token_hash, device_token_prefix)
       VALUES ($1, $2, $3)
       RETURNING id, name`,
      ["Primary Android Phone", deviceToken.hash, deviceToken.displayPrefix]
    );

    console.log("Seeded demo project and device:");
    console.log("  Project ID :", projectRes.rows[0].id);
    console.log("  API Key    :", projectToken.raw);
    console.log("  Device ID  :", deviceRes.rows[0].id);
    console.log("  Device Tok :", deviceToken.raw);
    console.log("\nSave these tokens — only their SHA-256 hashes are stored in Postgres.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
