import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import pgSession from 'connect-pg-simple';
import helmet from 'helmet';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import sanitizeHtml from 'sanitize-html';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import { pool, query, one, ensureDatabaseReady } from './db.js';
import { mergeTemplate, leadName } from './services/merge.js';
import { sendEmail } from './services/email.js';
import { invoiceNumber, receiptNumber, createInvoicePdf } from './services/invoice.js';
import { createProposalPdf } from './services/proposal.js';
import { parseLeadFileRaw, getHeadersFromRows, suggestMapping, mapRawRows, importLeads, importFields } from './services/importer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PgStore = pgSession(session);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const LOCAL_LOGO_WEB_PATH = '/public/images/ncf-logo.jpg';
const sanitizeEmailOptions = {
  allowVulnerableTags: true,
  allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'style', 'table', 'thead', 'tbody', 'tr', 'td', 'th']),
  allowedSchemesByTag: {
    img: ['http', 'https', 'data', 'cid']
  },
  allowedAttributes: {
    '*': ['style', 'class'],
    a: ['href', 'name', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height', 'style'],
    td: ['colspan', 'rowspan', 'align', 'valign'],
    th: ['colspan', 'rowspan', 'align', 'valign']
  }
};

function htmlForComposePreview(html = '') {
  return String(html).replaceAll('cid:ncf-logo', LOCAL_LOGO_WEB_PATH);
}

function buildUserName(firstName = '', lastName = '') {
  return [String(firstName || '').trim(), String(lastName || '').trim()].filter(Boolean).join(' ');
}

app.set('view engine', 'ejs');
app.set('views', path.join(process.cwd(), 'views'));
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));
app.use('/public', express.static(path.join(process.cwd(), 'public')));
app.use((req, res, next) => {
  res.locals.user = null;
  res.locals.flash = null;
  next();
});

await ensureDatabaseReady();
app.use(session({
  store: new PgStore({ pool, createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || 'development-only-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' }
}));

app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  next();
});
function flash(req, type, message) { req.session.flash = { type, message }; }
function requireLogin(req, res, next) { if (req.session.user) return next(); res.redirect('/login'); }
function requireAdmin(req, res, next) { if (req.session.user?.role === 'admin') return next(); res.status(403).send('Forbidden'); }

app.get('/login', (req, res) => res.render('auth/login'));
app.post('/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = await one('SELECT * FROM users WHERE lower(email)=lower($1) AND is_active=true', [email]);
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    flash(req, 'error', 'Invalid login.');
    return res.redirect('/login');
  }
  req.session.user = {
    id: user.id,
    name: buildUserName(user.first_name, user.last_name) || user.name,
    first_name: user.first_name,
    last_name: user.last_name,
    email: user.email,
    role: user.role
  };
  res.redirect('/');
});
app.post('/logout', (req, res) => req.session.destroy(() => res.redirect('/login')));
app.get('/profile', requireLogin, async (req, res) => {
  const profile = await one('SELECT id, name, first_name, last_name, email, role FROM users WHERE id=$1', [req.session.user.id]);
  res.render('auth/profile', { profile });
});
app.post('/profile', requireLogin, async (req, res) => {
  const firstName = String(req.body.first_name || '').trim();
  const lastName = String(req.body.last_name || '').trim();
  const name = buildUserName(firstName, lastName);
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!firstName || !lastName || !email) {
    flash(req, 'error', 'First name, last name and email are required.');
    return res.redirect('/profile');
  }
  const existing = await one('SELECT id FROM users WHERE lower(email)=lower($1) AND id<>$2', [email, req.session.user.id]);
  if (existing) {
    flash(req, 'error', 'That email is already in use.');
    return res.redirect('/profile');
  }
  if (password) {
    const hash = await bcrypt.hash(password, 12);
    await query('UPDATE users SET name=$1, first_name=$2, last_name=$3, email=$4, password_hash=$5 WHERE id=$6', [name, firstName, lastName, email, hash, req.session.user.id]);
  } else {
    await query('UPDATE users SET name=$1, first_name=$2, last_name=$3, email=$4 WHERE id=$5', [name, firstName, lastName, email, req.session.user.id]);
  }
  req.session.user = { ...req.session.user, name, first_name: firstName, last_name: lastName, email };
  flash(req, 'success', 'Profile updated.');
  res.redirect('/profile');
});
app.get('/', requireLogin, async (req, res) => {
  const [statusRows, stageRows, totals, myLeads, recent, followups] = await Promise.all([
    query(`SELECT status, COUNT(*) AS count FROM leads GROUP BY status ORDER BY count DESC`),
    query(`SELECT opportunity_stage, COUNT(*) AS count FROM leads GROUP BY opportunity_stage ORDER BY count DESC`),
    query(`SELECT
      (SELECT COUNT(*) FROM leads) AS total,
      COALESCE(SUM(CASE WHEN i.status <> 'paid' THEN i.amount END), 0) AS pipeline,
      COALESCE(SUM(CASE WHEN i.status = 'paid' THEN i.amount END), 0) AS won
      FROM invoices i`),
    query(`SELECT COUNT(*) AS count FROM leads WHERE assigned_to=$1`, [req.session.user.id]),
    query(`SELECT l.id, l.reference_number, l.company_name, l.status, l.updated_at, u.name AS owner FROM leads l LEFT JOIN users u ON u.id=l.assigned_to ORDER BY l.updated_at DESC LIMIT 8`),
    query(`SELECT c.next_follow_up_at, l.id AS lead_id, l.company_name, l.reference_number, c.note FROM call_notes c JOIN leads l ON l.id=c.lead_id WHERE c.next_follow_up_at IS NOT NULL AND c.next_follow_up_at >= now() ORDER BY c.next_follow_up_at ASC LIMIT 6`)
  ]);
  res.render('dashboard', {
    statusCounts: statusRows.rows,
    stageCounts: stageRows.rows,
    totals: totals.rows[0],
    myCount: myLeads.rows[0].count,
    recent: recent.rows,
    followups: followups.rows
  });
});

app.get('/leads', requireLogin, async (req, res) => {
  const { status = '', q = '' } = req.query;
  const rows = await query(`SELECT l.*, u.name AS owner FROM leads l LEFT JOIN users u ON u.id=l.assigned_to WHERE ($1='' OR l.status=$1) AND ($2='' OR l.company_name ILIKE '%'||$2||'%' OR l.reference_number ILIKE '%'||$2||'%' OR l.email ILIKE '%'||$2||'%') ORDER BY l.updated_at DESC LIMIT 200`, [status, q]);
  res.render('leads/index', { leads: rows.rows, status, q });
});
app.get('/leads/new', requireLogin, (req, res) => res.render('leads/new'));
app.post('/leads', requireLogin, async (req, res) => {
  const max = await one("SELECT COALESCE(MAX((regexp_match(reference_number, 'VGPL([0-9]+)'))[1]::int),0) AS max FROM leads WHERE reference_number ~ '^VGPL[0-9]+$'");
  const ref = `VGPL${String(Number(max.max || 0) + 1).padStart(6, '0')}`;
  const lead = await one(`INSERT INTO leads(reference_number,company_name,abn,contact_first_name,contact_last_name,job_title,email,phone,phone_secondary,status,opportunity_stage,assigned_to,expected_amount,donation_tier,revenue_band,industry,source) VALUES($1,$2,NULLIF($3,''),$4,$5,NULLIF($6,''),$7,$8,NULLIF($9,''),$10,$11,$12,NULLIF($13,'')::numeric,$14,NULLIF($15,''),NULLIF($16,''),$17) RETURNING *`, [ref, req.body.company_name, req.body.abn || '', req.body.contact_first_name || null, req.body.contact_last_name || null, req.body.job_title || '', req.body.email || null, req.body.phone || null, req.body.phone_secondary || '', req.body.status || 'new', req.body.opportunity_stage || 'prospecting', req.session.user.id, req.body.expected_amount || '', req.body.donation_tier || null, req.body.revenue_band || '', req.body.industry || '', req.body.source || 'manual']);
  res.redirect(`/leads/${lead.id}`);
});
app.get('/leads/:id', requireLogin, async (req, res) => {
  const lead = await one('SELECT l.*, u.name AS owner FROM leads l LEFT JOIN users u ON u.id=l.assigned_to WHERE l.id=$1', [req.params.id]);
  if (!lead) return res.status(404).send('Lead not found');
  const notes = (await query('SELECT c.*, u.name AS user_name FROM call_notes c JOIN users u ON u.id=c.user_id WHERE lead_id=$1 ORDER BY created_at DESC', [lead.id])).rows;
  const emails = (await query('SELECT * FROM email_log WHERE lead_id=$1 ORDER BY sent_at DESC LIMIT 20', [lead.id])).rows;
  const invoices = (await query('SELECT * FROM invoices WHERE lead_id=$1 ORDER BY created_at DESC', [lead.id])).rows;
  const templates = (await query('SELECT id, template_key, name, subject FROM email_templates ORDER BY name')).rows;
  res.render('leads/show', { lead, notes, emails, invoices, templates });
});
app.get('/leads/:id/edit', requireLogin, async (req, res) => {
  const lead = await one('SELECT * FROM leads WHERE id=$1', [req.params.id]);
  if (!lead) return res.status(404).send('Lead not found');
  res.render('leads/edit', { lead });
});
app.post('/leads/:id/edit', requireLogin, async (req, res) => {
  await query(
    `UPDATE leads SET company_name=$1, abn=NULLIF($2,''), contact_first_name=NULLIF($3,''), contact_last_name=NULLIF($4,''),
      job_title=NULLIF($5,''), email=NULLIF($6,''), phone=NULLIF($7,''), phone_secondary=NULLIF($8,''), address=NULLIF($9,''), suburb=NULLIF($10,''),
      state=NULLIF($11,''), postcode=NULLIF($12,''), status=$13, opportunity_stage=$14,
       donation_tier=NULLIF($15,''), expected_amount=NULLIF($16,'')::numeric, revenue_band=NULLIF($17,''), industry=NULLIF($18,''), source=NULLIF($19,''),
       updated_at=now() WHERE id=$20`,
    [req.body.company_name, req.body.abn || '', req.body.contact_first_name || '', req.body.contact_last_name || '',
      req.body.job_title || '', req.body.email || '', req.body.phone || '', req.body.phone_secondary || '', req.body.address || '', req.body.suburb || '',
      req.body.state || '', req.body.postcode || '', req.body.status, req.body.opportunity_stage || '',
        req.body.donation_tier || '', req.body.expected_amount || '', req.body.revenue_band || '', req.body.industry || '', req.body.source || '', req.params.id]
  );
  flash(req, 'success', 'Lead updated.');
  res.redirect(`/leads/${req.params.id}`);
});
app.post('/leads/:id/notes', requireLogin, async (req, res) => {
  await query('INSERT INTO call_notes(lead_id,user_id,note,outcome,next_follow_up_at) VALUES($1,$2,$3,$4,NULLIF($5,\'\')::timestamptz)', [req.params.id, req.session.user.id, req.body.note, req.body.outcome || null, req.body.next_follow_up_at || '']);
  await query('UPDATE leads SET status=COALESCE(NULLIF($2,\'\'),status), opportunity_stage=COALESCE(NULLIF($3,\'\'),opportunity_stage), updated_at=now() WHERE id=$1', [req.params.id, req.body.status || '', req.body.opportunity_stage || '']);
  res.redirect(`/leads/${req.params.id}`);
});

app.get('/leads/:id/email/custom', requireLogin, async (req, res) => {
  const lead = await one('SELECT * FROM leads WHERE id=$1', [req.params.id]);
  if (!lead) return res.status(404).send('Lead not found');
  const subject = `Quick follow-up from ${process.env.NCF_NAME || 'National Cancer Foundation Ltd'}`;
  const html = `<div style="font-family:Arial,sans-serif;color:#17202a;line-height:1.55"><p>Hi ${lead.contact_first_name || 'there'},</p><p></p><p>Kind regards,<br>${req.session.user.name}<br><em>On behalf of ${process.env.NCF_NAME || 'National Cancer Foundation Ltd'}</em></p><p><img src="cid:ncf-logo" alt="National Cancer Foundation" style="height:56px;width:auto;display:block;margin:8px 0 10px"></p><p style="font-size:12px;color:#64748b">Lead reference: ${lead.reference_number}</p><p style="font-size:12px;color:#64748b">${process.env.NCF_NAME || 'National Cancer Foundation Ltd'} is a registered charity and Deductible Gift Recipient (DGR) in Australia. Donations of $2 or more may be tax deductible. ABN ${process.env.NCF_ABN || 'ADD ABN'}.</p></div>`;
  res.render('templates/compose', { lead, template: { name: 'Custom Email' }, subject, html: htmlForComposePreview(html) });
});

app.get('/leads/:id/email/:templateId', requireLogin, async (req, res) => {
  const lead = await one('SELECT * FROM leads WHERE id=$1', [req.params.id]);
  const template = await one('SELECT * FROM email_templates WHERE id=$1', [req.params.templateId]);
  const subject = mergeTemplate(template.subject, lead, { senderName: req.session.user.name });
  const html = mergeTemplate(template.html_body, lead, { senderName: req.session.user.name });
  res.render('templates/compose', { lead, template, subject, html: htmlForComposePreview(html) });
});

app.post('/leads/:id/email/custom', requireLogin, async (req, res) => {
  const lead = await one('SELECT * FROM leads WHERE id=$1', [req.params.id]);
  if (!lead) return res.status(404).send('Lead not found');
  const html = sanitizeHtml(req.body.html, sanitizeEmailOptions);
  await sendEmail({ lead, user: req.session.user, templateId: null, templateKey: 'custom', to: req.body.to, subject: req.body.subject, html });
  flash(req, 'success', 'Custom email sent and logged.');
  res.redirect(`/leads/${lead.id}`);
});

app.post('/leads/:id/email/:templateId', requireLogin, async (req, res) => {
  const lead = await one('SELECT * FROM leads WHERE id=$1', [req.params.id]);
  const template = await one('SELECT * FROM email_templates WHERE id=$1', [req.params.templateId]);
  const html = sanitizeHtml(req.body.html, sanitizeEmailOptions);
  const attachments = [];
  if (template.template_key === 'proposal-send') {
    const proposalPath = await createProposalPdf({ lead });
    attachments.push({
      filename: `${lead.reference_number}-proposal.pdf`,
      contentType: 'application/pdf',
      buffer: fs.readFileSync(proposalPath)
    });
  }
  await sendEmail({ lead, user: req.session.user, templateId: template.id, templateKey: template.template_key, to: req.body.to, subject: req.body.subject, html, attachments });
  flash(req, 'success', 'Email sent and logged.');
  res.redirect(`/leads/${lead.id}`);
});

app.get('/leads/:id/proposal.pdf', requireLogin, async (req, res) => {
  const lead = await one('SELECT * FROM leads WHERE id=$1', [req.params.id]);
  if (!lead) return res.status(404).send('Lead not found');
  const proposalPath = await createProposalPdf({ lead });
  return res.download(proposalPath, `${lead.reference_number}-proposal.pdf`);
});

app.post('/leads/:id/send-proposal', requireLogin, async (req, res) => {
  const lead = await one('SELECT * FROM leads WHERE id=$1', [req.params.id]);
  if (!lead) return res.status(404).send('Lead not found');
  if (!lead.email) {
    flash(req, 'error', 'Lead must have an email address before sending a proposal.');
    return res.redirect(`/leads/${lead.id}`);
  }

  const template = await one("SELECT * FROM email_templates WHERE template_key='proposal-send'");
  if (!template) {
    flash(req, 'error', 'Proposal email template is missing. Run db:init to seed templates.');
    return res.redirect(`/leads/${lead.id}`);
  }

  const proposalPath = await createProposalPdf({ lead });
  const html = mergeTemplate(template.html_body, lead, { senderName: req.session.user.name });
  const subject = mergeTemplate(template.subject, lead, { senderName: req.session.user.name });
  const attachment = [{
    filename: `${lead.reference_number}-proposal.pdf`,
    contentType: 'application/pdf',
    buffer: fs.readFileSync(proposalPath)
  }];

  await sendEmail({
    lead,
    user: req.session.user,
    templateId: template.id,
    templateKey: template.template_key,
    to: lead.email,
    subject,
    html,
    attachments: attachment
  });

  flash(req, 'success', 'Proposal sent with branded PDF attachment.');
  return res.redirect(`/leads/${lead.id}`);
});

app.post('/leads/:id/invoices', requireLogin, async (req, res) => {
  const lead = await one('SELECT * FROM leads WHERE id=$1', [req.params.id]);
  const number = invoiceNumber(lead.reference_number);
  let invoice = await one('INSERT INTO invoices(lead_id,user_id,invoice_number,amount,status) VALUES($1,$2,$3,$4,$5) RETURNING *', [lead.id, req.session.user.id, number, req.body.amount, 'issued']);
  const pdfPath = await createInvoicePdf({ invoice, lead, documentType: 'invoice' });
  invoice = await one('UPDATE invoices SET pdf_path=$1 WHERE id=$2 RETURNING *', [pdfPath, invoice.id]);
  flash(req, 'success', `Invoice ${invoice.invoice_number} created.`);
  res.redirect(`/leads/${lead.id}`);
});

app.post('/invoices/:id/send-invoice', requireLogin, async (req, res) => {
  const invoice = await one('SELECT i.*, l.* FROM invoices i JOIN leads l ON l.id=i.lead_id WHERE i.id=$1', [req.params.id]);
  const template = await one("SELECT * FROM email_templates WHERE template_key='invoice-request'");
  const lead = invoice;
  const invoicePdf = await createInvoicePdf({ invoice, lead, documentType: 'invoice' });
  const html = mergeTemplate(template.html_body, lead, {
    senderName: req.session.user.name,
    invoiceNumber: invoice.invoice_number,
    donationAmount: Number(invoice.amount).toFixed(2),
    paymentReference: invoice.payway_reference || invoice.invoice_number
  });
  const attachment = [{ filename: `${invoice.invoice_number}.pdf`, contentType: 'application/pdf', buffer: fs.readFileSync(invoicePdf) }];
  await sendEmail({ lead, user: req.session.user, templateId: template.id, templateKey: template.template_key, to: invoice.email, subject: mergeTemplate(template.subject, lead), html, attachments: attachment });
  flash(req, 'success', 'Invoice email sent.');
  res.redirect(`/leads/${invoice.lead_id}`);
});

app.post('/invoices/:id/record-payment', requireLogin, async (req, res) => {
  const invoice = await one('SELECT i.*, l.company_name, l.reference_number, l.id AS lead_id FROM invoices i JOIN leads l ON l.id=i.lead_id WHERE i.id=$1', [req.params.id]);
  const paymentReference = String(req.body.payment_reference || '').trim();
  if (!paymentReference) {
    flash(req, 'error', 'Payment Reference is required.');
    return res.redirect(`/leads/${invoice.lead_id}`);
  }
  const rct = receiptNumber(invoice.reference_number);
  await query('INSERT INTO payments(invoice_id,lead_id,amount,provider_reference,receipt_number,status,raw_response) VALUES($1,$2,$3,$4,$5,$6,$7)', [invoice.id, invoice.lead_id, invoice.amount, paymentReference, rct, 'paid', { manual: true }]);
  await query('UPDATE invoices SET status=$1, payway_reference=$2, paid_at=now() WHERE id=$3', ['paid', paymentReference, invoice.id]);

  const template = await one("SELECT * FROM email_templates WHERE template_key='donation-thanks'");
  const lead = await one('SELECT * FROM leads WHERE id=$1', [invoice.lead_id]);
  const receiptPdf = await createInvoicePdf({ invoice: { ...invoice, status: 'paid', payway_reference: paymentReference }, lead, documentType: 'receipt', paymentReference, receiptNumber: rct });
  const html = mergeTemplate(template.html_body, { ...lead, reference_number: invoice.reference_number }, {
    senderName: req.session.user.name,
    invoiceNumber: invoice.invoice_number,
    donationAmount: Number(invoice.amount).toFixed(2),
    receiptNumber: rct,
    paymentReference
  });
  const attachment = [{ filename: `${rct}.pdf`, contentType: 'application/pdf', buffer: fs.readFileSync(receiptPdf) }];
  await sendEmail({ lead: { ...lead, reference_number: invoice.reference_number }, user: req.session.user, templateId: template.id, templateKey: template.template_key, to: lead.email, subject: mergeTemplate(template.subject, lead), html, attachments: attachment });

  flash(req, 'success', `Payment recorded and receipt emailed. Receipt ${rct}.`);
  res.redirect(`/leads/${invoice.lead_id}`);
});

app.get('/imports/new', requireLogin, requireAdmin, (req, res) => {
  if (req.session.importDraft?.path && fs.existsSync(req.session.importDraft.path)) {
    fs.unlinkSync(req.session.importDraft.path);
  }
  delete req.session.importDraft;
  res.render('imports/new');
});

app.post('/imports', requireLogin, requireAdmin, upload.single('lead_file'), async (req, res) => {
  if (!req.file) {
    flash(req, 'error', 'Please choose a file to import.');
    return res.redirect('/imports/new');
  }
  const rawRows = await parseLeadFileRaw(req.file.buffer, req.file.originalname);
  const headers = getHeadersFromRows(rawRows);
  if (!headers.length) {
    flash(req, 'error', 'No headers were found in the uploaded file.');
    return res.redirect('/imports/new');
  }
  const suggested = suggestMapping(headers.map(h => h.original));
  const draftPath = path.join(os.tmpdir(), `ncf-import-${randomUUID()}.bin`);
  fs.writeFileSync(draftPath, req.file.buffer);
  if (req.session.importDraft?.path && fs.existsSync(req.session.importDraft.path)) {
    fs.unlinkSync(req.session.importDraft.path);
  }
  req.session.importDraft = { path: draftPath, filename: req.file.originalname };
  const sampleRows = rawRows.slice(0, 5);
  res.render('imports/map', { filename: req.file.originalname, headers, suggested, sampleRows, importFields });
});

app.post('/imports/preview', requireLogin, requireAdmin, upload.single('lead_file'), async (req, res) => {
  if (!req.file) {
    flash(req, 'error', 'Please choose a file to import.');
    return res.redirect('/imports/new');
  }
  const rawRows = await parseLeadFileRaw(req.file.buffer, req.file.originalname);
  const headers = getHeadersFromRows(rawRows);
  if (!headers.length) {
    flash(req, 'error', 'No headers were found in the uploaded file.');
    return res.redirect('/imports/new');
  }
  const suggested = suggestMapping(headers.map(h => h.original));
  const draftPath = path.join(os.tmpdir(), `ncf-import-${randomUUID()}.bin`);
  fs.writeFileSync(draftPath, req.file.buffer);
  if (req.session.importDraft?.path && fs.existsSync(req.session.importDraft.path)) {
    fs.unlinkSync(req.session.importDraft.path);
  }
  req.session.importDraft = { path: draftPath, filename: req.file.originalname };
  const sampleRows = rawRows.slice(0, 5);
  res.render('imports/map', { filename: req.file.originalname, headers, suggested, sampleRows, importFields });
});

app.post('/imports/confirm', requireLogin, requireAdmin, async (req, res) => {
  const draft = req.session.importDraft;
  if (!draft?.path || !fs.existsSync(draft.path)) {
    flash(req, 'error', 'Import draft expired. Please upload the file again.');
    return res.redirect('/imports/new');
  }
  const buffer = fs.readFileSync(draft.path);
  const rawRows = await parseLeadFileRaw(buffer, draft.filename);
  const headers = getHeadersFromRows(rawRows);
  const bodyMapping = req.body.mapping || {};
  const mapping = {};
  for (const header of headers) {
    const target = String(bodyMapping[header.normal] || '').trim();
    if (target) mapping[header.normal] = target;
  }
  const rows = mapRawRows(rawRows, mapping);
  const result = await importLeads({ userId: req.session.user.id, filename: draft.filename, rows });
  fs.unlinkSync(draft.path);
  delete req.session.importDraft;
  res.render('imports/result', { result });
});

app.get('/users', requireLogin, requireAdmin, async (req, res) => {
  const users = (await query('SELECT id, name, first_name, last_name, email, role, is_active, created_at FROM users ORDER BY created_at ASC')).rows;
  res.render('users/index', { users });
});
app.get('/users/new', requireLogin, requireAdmin, (req, res) => res.render('users/new'));
app.post('/users', requireLogin, requireAdmin, async (req, res) => {
  const firstName = String(req.body.first_name || '').trim();
  const lastName = String(req.body.last_name || '').trim();
  const name = buildUserName(firstName, lastName);
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!firstName || !lastName || !email || !password) { flash(req, 'error', 'First name, last name, email and password are required.'); return res.redirect('/users/new'); }
  const existing = await one('SELECT id FROM users WHERE lower(email)=lower($1)', [email]);
  if (existing) { flash(req, 'error', 'A user with that email already exists.'); return res.redirect('/users/new'); }
  const hash = await bcrypt.hash(password, 12);
  await query('INSERT INTO users(name,first_name,last_name,email,password_hash,role) VALUES($1,$2,$3,$4,$5,$6)', [name, firstName, lastName, email, hash, req.body.role === 'admin' ? 'admin' : 'sales']);
  flash(req, 'success', `User ${email} created.`);
  res.redirect('/users');
});
app.post('/users/:id/toggle', requireLogin, requireAdmin, async (req, res) => {
  if (req.params.id === req.session.user.id) { flash(req, 'error', 'You cannot deactivate yourself.'); return res.redirect('/users'); }
  await query('UPDATE users SET is_active = NOT is_active WHERE id=$1', [req.params.id]);
  res.redirect('/users');
});

app.use((error, req, res, next) => {
  console.error(error);
  res.status(500).render('error', { error });
});

app.listen(process.env.PORT || 3000, () => console.log(`NCF CRM running on http://localhost:${process.env.PORT || 3000}`));
