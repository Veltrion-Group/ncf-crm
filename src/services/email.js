import nodemailer from 'nodemailer';
import { htmlToText } from 'html-to-text';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { query } from '../db.js';

const NCF_LOGO_URL = 'https://assets.cdn.thewebconsole.com/S3WEB4802/images/NCF-logo.jpg';
const LOCAL_LOGO_WEB_PATH = '/public/images/ncf-logo.jpg';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_LOGO_PATH = path.join(__dirname, '../../public/images/ncf-logo.jpg');
let inlineLogoAttachment;

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'email-smtp.us-east-1.amazonaws.com',
  port: Number(process.env.SMTP_PORT) || 587,
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

function encodeSubject(subject) {
  return subject.replace(/[\r\n]/g, ' ');
}

function senderDomain() {
  if (process.env.OUTBOUND_EMAIL_DOMAIN) return process.env.OUTBOUND_EMAIL_DOMAIN;
  const fallback = process.env.SES_FROM_EMAIL || process.env.SES_REPLY_TO || '';
  return fallback.includes('@') ? fallback.split('@')[1] : 'ncfwa.org.au';
}

function senderLocalPart(name = '') {
  return String(name || 'ncf team')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '.')
    .replace(/\.+/g, '.')
    .replace(/^-+|-+$/g, '')
    .replace(/^\.+|\.+$/g, '') || 'ncf.team';
}

function senderEmailAddress(user = {}) {
  if (user.senderEmail) return user.senderEmail;
  return `${senderLocalPart(user.name)}@${senderDomain()}`;
}

async function getInlineNcfLogoAttachment() {
  if (!inlineLogoAttachment) {
    try {
      const buffer = fs.readFileSync(LOCAL_LOGO_PATH);
      inlineLogoAttachment = {
        filename: 'ncf-logo.jpg',
        content: buffer,
        contentType: 'image/jpeg',
        cid: 'ncf-logo'
      };
    } catch {
      inlineLogoAttachment = null;
    }
  }
  return inlineLogoAttachment;
}

export async function sendEmail({ lead, user, templateId, templateKey, to, subject, html, attachments = [] }) {
  const fromAddress = senderEmailAddress(user);
  const fromName = `${user?.name || 'NCF Team'} on behalf of ${process.env.NCF_NAME || 'National Cancer Foundation Ltd'}`;
  const from = `${fromName} <${fromAddress}>`;
  const replyTo = fromAddress;
  const inlineLogo = await getInlineNcfLogoAttachment();
  const htmlWithInlineLogo = String(html || '')
    .replaceAll(NCF_LOGO_URL, 'cid:ncf-logo')
    .replaceAll(LOCAL_LOGO_WEB_PATH, 'cid:ncf-logo');
  const mappedAttachments = attachments.map(a => ({
    filename: a.filename,
    content: a.buffer,
    contentType: a.contentType,
    cid: a.cid,
  }));
  if (inlineLogo && !mappedAttachments.some(a => a.cid === 'ncf-logo')) {
    mappedAttachments.push(inlineLogo);
  }

  const mailOptions = {
    from,
    to,
    replyTo: replyTo || undefined,
    subject: encodeSubject(subject),
    html: htmlWithInlineLogo,
    text: htmlToText(htmlWithInlineLogo, { wordwrap: 100 }),
    attachments: mappedAttachments,
  };

  const info = await transporter.sendMail(mailOptions);
  await query(
    'INSERT INTO email_log(lead_id,user_id,template_id,to_email,subject,html_body,ses_message_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [lead.id, user.id, templateId, to, subject, html, info.messageId || null]
  );
  await query('UPDATE leads SET updated_at=now() WHERE id=$1', [lead.id]);
  return info.messageId;
}
