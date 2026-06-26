import pg from 'pg';
const { Pool, Client } = pg;

function firstNonEmpty(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && String(value).trim() !== '') return String(value).trim();
  }
  return '';
}

function parseBool(value) {
  return ['1', 'true', 'yes', 'on', 'require'].includes(String(value || '').trim().toLowerCase());
}

const host = firstNonEmpty(process.env.DB_HOST, process.env.PGHOST, process.env.RDS_HOSTNAME);
const port = Number(firstNonEmpty(process.env.DB_PORT, process.env.PGPORT, process.env.RDS_PORT, '5432'));
const database = firstNonEmpty(process.env.DB_NAME, process.env.PGDATABASE, process.env.RDS_DB_NAME);
const user = firstNonEmpty(process.env.DB_USER, process.env.PGUSER, process.env.RDS_MASTER_USERNAME, process.env.MASTER_USERNAME);
const password = firstNonEmpty(process.env.DB_PASSWORD, process.env.PGPASSWORD, process.env.RDS_MASTER_PASSWORD, process.env.MASTER_PASSWORD);
const sslEnabled = parseBool(firstNonEmpty(process.env.DATABASE_SSL, process.env.DB_SSL, process.env.PGSSLMODE));
const rejectUnauthorized = !['0', 'false', 'no', 'off'].includes(String(process.env.DB_SSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase());

const poolConfig = {
  ssl: sslEnabled ? { rejectUnauthorized } : false
};

if (host && database && user) {
  poolConfig.host = host;
  poolConfig.port = port;
  poolConfig.database = database;
  poolConfig.user = user;
  if (password) poolConfig.password = password;
} else {
  poolConfig.connectionString = process.env.DATABASE_URL;
}

export const pool = new Pool(poolConfig);

function quoteIdent(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

let databaseReady = false;

async function tryCreateMissingDatabase() {
  if (!host || !user || !database) return false;
  const allowCreate = !['0', 'false', 'no', 'off'].includes(String(process.env.DB_CREATE_IF_MISSING || 'true').trim().toLowerCase());
  if (!allowCreate) return false;

  const adminDatabase = firstNonEmpty(process.env.DB_ADMIN_DATABASE, 'postgres');
  const adminClient = new Client({
    host,
    port,
    user,
    password,
    database: adminDatabase,
    ssl: poolConfig.ssl
  });

  await adminClient.connect();
  try {
    const existing = await adminClient.query('SELECT 1 FROM pg_database WHERE datname=$1', [database]);
    if (existing.rowCount > 0) return true;
    await adminClient.query(`CREATE DATABASE ${quoteIdent(database)}`);
    return true;
  } finally {
    await adminClient.end();
  }
}

export async function ensureDatabaseReady() {
  if (databaseReady) return;
  try {
    await pool.query('SELECT 1');
    databaseReady = true;
    return;
  } catch (error) {
    if (error?.code !== '3D000') throw error;
  }

  const created = await tryCreateMissingDatabase();
  if (!created) {
    const err = new Error(`Database "${database || '(unset DB_NAME)'}" does not exist and could not be created automatically.`);
    err.code = '3D000';
    throw err;
  }

  await pool.query('SELECT 1');
  databaseReady = true;
}

export async function query(text, params = []) {
  return pool.query(text, params);
}

export async function one(text, params = []) {
  const result = await query(text, params);
  return result.rows[0] || null;
}

export async function tx(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
