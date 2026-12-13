/**
 * Apply schema.sql against a specific env file:
 *   node scripts/apply-schema-env.js .env
 *   node scripts/apply-schema-env.js .env.production
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const envPath = process.argv[2] || '.env';
const absEnv = path.resolve(process.cwd(), envPath);
if (!fs.existsSync(absEnv)) {
  console.error('Env file not found:', absEnv);
  process.exit(1);
}

function loadEnv(filePath) {
  const out = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i === -1) continue;
    out[line.slice(0, i)] = line.slice(i + 1).replace(/^['"]|['"]$/g, '');
  }
  return out;
}

(async () => {
  const env = loadEnv(absEnv);
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL missing in', envPath);
    process.exit(1);
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false }
  });

  try {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
    await pool.query(sql);
    const checks = await pool.query(
      `SELECT
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'apartments' AND column_name = 'owner_user_id'
         ) AS apartments_owner,
         EXISTS (
           SELECT 1 FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = 'vendors'
         ) AS vendors_table,
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'vendors' AND column_name = 'cost_amount'
         ) AS vendor_cost,
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'expenses' AND column_name = 'vendor_id'
         ) AS expense_vendor,
         EXISTS (
           SELECT 1 FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = 'vendor_votes'
         ) AS votes_table,
         EXISTS (
           SELECT 1 FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = 'vendor_buildings'
         ) AS vendor_buildings_table,
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'messages' AND column_name = 'message_type'
         ) AS messages_proposal_cols,
         EXISTS (
           SELECT 1 FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = 'proposal_ballots'
         ) AS proposal_ballots_table`
    );
    console.log(`Schema OK on ${envPath}:`, checks.rows[0]);
  } catch (err) {
    console.error(`Schema apply failed for ${envPath}:`, err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
