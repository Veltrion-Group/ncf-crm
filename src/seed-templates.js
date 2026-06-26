import fs from 'fs';
import path from 'path';
import { query } from './db.js';

const templates = [
  ['intro', 'Introductory Email', 'Invitation to become a WA Founding Business Supporter', 'intro.html'],
  ['followup', 'Follow-up Email', 'Following up: WA Founding Business Supporters Against Cancer', 'followup.html'],
  ['meeting-request', 'Meeting Request', 'Brief call about becoming a WA Founding Business Supporter', 'meeting-request.html'],
  ['proposal-send', 'Send Proposal', 'WA Founding Business Supporters Proposal', 'proposal-send.html'],
  ['invoice-request', 'Invoice Email', 'Donation invoice from National Cancer Foundation', 'invoice-request.html'],
  ['donation-thanks', 'Donation Thank You / Receipt', 'Thank you for supporting National Cancer Foundation', 'donation-thanks.html']
];

export async function seedTemplates() {
  for (const [key, name, subject, file] of templates) {
    const html = fs.readFileSync(path.join(process.cwd(), 'templates', file), 'utf8');
    await query(`
      INSERT INTO email_templates(template_key,name,subject,html_body)
      VALUES($1,$2,$3,$4)
      ON CONFLICT(template_key) DO UPDATE SET name=EXCLUDED.name, subject=EXCLUDED.subject, html_body=EXCLUDED.html_body, updated_at=now()
    `, [key, name, subject, html]);
  }
}
