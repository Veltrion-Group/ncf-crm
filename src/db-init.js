import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { query, one, pool } from './db.js';
import { seedTemplates } from './seed-templates.js';

function splitNameParts(name = '') {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' ')
  };
}

const schema = fs.readFileSync(path.join(process.cwd(), 'db/schema.sql'), 'utf8');
await query(schema);
await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name text");
await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name text");
await query(`UPDATE users
  SET first_name = COALESCE(NULLIF(first_name,''), split_part(name, ' ', 1)),
      last_name = COALESCE(NULLIF(last_name,''), NULLIF(btrim(substr(name, length(split_part(name, ' ', 1)) + 1)), ''))
  WHERE name IS NOT NULL AND (first_name IS NULL OR first_name = '' OR last_name IS NULL)`);
await query("ALTER TABLE leads ADD COLUMN IF NOT EXISTS abn text");
await query("ALTER TABLE leads ADD COLUMN IF NOT EXISTS job_title text");
await query("ALTER TABLE leads ADD COLUMN IF NOT EXISTS revenue_band text");
await query("ALTER TABLE leads ADD COLUMN IF NOT EXISTS industry text");
await query("ALTER TABLE leads ADD COLUMN IF NOT EXISTS phone_secondary text");

const adminEmail = process.env.CRM_ADMIN_EMAIL;
const adminPassword = process.env.CRM_ADMIN_PASSWORD;
const adminName = process.env.CRM_ADMIN_NAME || 'Admin User';
if (adminEmail && adminPassword) {
  const existing = await one('SELECT id FROM users WHERE email=$1', [adminEmail]);
  if (!existing) {
    const hash = await bcrypt.hash(adminPassword, 12);
    const { firstName, lastName } = splitNameParts(adminName);
    await query('INSERT INTO users(name,first_name,last_name,email,password_hash,role) VALUES($1,$2,$3,$4,$5,$6)', [adminName, firstName || adminName, lastName || null, adminEmail, hash, 'admin']);
    console.log(`Created admin user ${adminEmail}`);
  }
}
await seedTemplates();
console.log('Database initialised.');
await pool.end();
