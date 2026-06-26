import 'dotenv/config';
import { query, one, pool } from './db.js';
const admin = await one('SELECT id FROM users ORDER BY created_at ASC LIMIT 1');
await query(`
INSERT INTO leads(reference_number, company_name, contact_first_name, contact_last_name, email, phone, status, opportunity_stage, assigned_to, expected_amount, donation_tier, source)
VALUES('VGPL000001','Example WA Business','Alex','Taylor','alex@example.com','08 0000 0000','new','prospecting',$1,2500,'Business Supporter','seed')
ON CONFLICT(reference_number) DO NOTHING
`, [admin?.id || null]);
console.log('Seed data created.');
await pool.end();
