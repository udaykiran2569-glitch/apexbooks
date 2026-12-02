/* Applies schema.sql once. Safe to re-run: every statement is IF NOT EXISTS. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL missing'); process.exit(1); }

const clean = new URL(url);
clean.searchParams.delete('sslmode');
clean.searchParams.delete('sslrootcert');
const pool = new Pool({ connectionString: clean.toString(), ssl: { rejectUnauthorized: false } });
const here = path.dirname(fileURLToPath(import.meta.url));
const sql = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8');

try {
  await pool.query(sql);
  const { rows } = await pool.query("select table_name from information_schema.tables where table_schema='public' order by 1");
  console.log('tables:', rows.map((r) => r.table_name).join(', '));
} catch (e) {
  console.error('migration failed:', e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
