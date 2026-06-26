import readXlsxFile from 'read-excel-file/node';
import { parse } from 'csv-parse/sync';
import { tx } from '../db.js';

const headerMap = {
  // company
  company: 'company_name', company_name: 'company_name', organisation: 'company_name',
  business: 'company_name', businessname: 'company_name', business_name: 'company_name',
  businessnam: 'company_name',
  // first name
  first_name: 'contact_first_name', firstname: 'contact_first_name', given_name: 'contact_first_name',
  contact_first_name: 'contact_first_name',
  // last name
  last_name: 'contact_last_name', lastname: 'contact_last_name', surname: 'contact_last_name',
  family_name: 'contact_last_name', contact_last_name: 'contact_last_name',
  // job title
  job_title: 'job_title', jobtitle: 'job_title', title: 'job_title', position: 'job_title',
  // contact
  email: 'email', emailaddress: 'email', email_address: 'email',
  phone: 'phone', mobile: 'phone', phone2_mobile: 'phone', phone2_mob: 'phone',
  phone_secondary: 'phone_secondary', secondary_phone: 'phone_secondary', landline: 'phone_secondary',
  phone1_landline: 'phone_secondary', phone1_land: 'phone_secondary',
  // address
  address: 'address', ad1: 'address', address1: 'address', street: 'address',
  suburb: 'suburb', state: 'state', postcode: 'postcode', post_code: 'postcode',
  // lead fields
  source: 'source', expected_amount: 'expected_amount', donation_tier: 'donation_tier',
  revenue_band: 'revenue_band', revenue_tier: 'revenue_band', revenueband: 'revenue_band',
  annual_revenue_band: 'revenue_band', turnover_band: 'revenue_band', revenue_ban: 'revenue_band',
  industry: 'industry', industry_name: 'industry', industry_type: 'industry',
  abn: 'abn'
};

export const importFields = [
  { key: 'company_name', label: 'Company' },
  { key: 'contact_first_name', label: 'First Name' },
  { key: 'contact_last_name', label: 'Last Name' },
  { key: 'job_title', label: 'Job Title' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Mobile' },
  { key: 'phone_secondary', label: 'Secondary Phone (Landline)' },
  { key: 'address', label: 'Address' },
  { key: 'suburb', label: 'Suburb' },
  { key: 'state', label: 'State' },
  { key: 'postcode', label: 'Postcode' },
  { key: 'source', label: 'Source' },
  { key: 'expected_amount', label: 'Expected Amount' },
  { key: 'donation_tier', label: 'Donation Tier' },
  { key: 'revenue_band', label: 'Revenue Band' },
  { key: 'industry', label: 'Industry' },
  { key: 'abn', label: 'ABN' }
];

function normaliseHeader(header) {
  return String(header || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}
function nextRef(n) { return `VGPL${String(n).padStart(6, '0')}`; }
function isBlank(value) {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

export function suggestMapping(headers = []) {
  const mapping = {};
  for (const header of headers) {
    const normal = normaliseHeader(header);
    if (headerMap[normal]) mapping[normal] = headerMap[normal];
  }
  return mapping;
}

export function getHeadersFromRows(rawRows = []) {
  const seen = new Set();
  const headers = [];
  for (const row of rawRows) {
    for (const key of Object.keys(row || {})) {
      const normal = normaliseHeader(key);
      if (!normal || seen.has(normal)) continue;
      seen.add(normal);
      headers.push({ original: key, normal });
    }
  }
  return headers;
}

function mapRow(row, mapping = {}) {
  const out = { custom_fields: {} };
  for (const [key, value] of Object.entries(row)) {
    const normal = normaliseHeader(key);
    const target = mapping[normal] || headerMap[normal];
    const cleanValue = value && typeof value === 'object' && value.text ? value.text : value;
    if (target) {
      if (Object.prototype.hasOwnProperty.call(out, target)) {
        if (isBlank(out[target]) && !isBlank(cleanValue)) out[target] = cleanValue;
      } else {
        out[target] = cleanValue;
      }
    }
    else out.custom_fields[normal || key] = cleanValue;
  }
  return out;
}

export async function parseLeadFileRaw(buffer, filename) {
  const lower = filename.toLowerCase();
  let rawRows = [];
  if (lower.endsWith('.csv')) {
    rawRows = parse(buffer.toString('utf8'), { columns: true, skip_empty_lines: true, trim: true });
  } else {
    const rows = await readXlsxFile(buffer);
    const headers = rows[0] || [];
    rawRows = rows.slice(1).map(values => Object.fromEntries(headers.map((h, i) => [h || `column_${i + 1}`, values[i] ?? ''])));
  }
  return rawRows;
}

export function mapRawRows(rawRows = [], mapping = {}) {
  return rawRows.map(row => mapRow(row, mapping)).filter(row => row.company_name || row.email);
}

export async function parseLeadFile(buffer, filename) {
  const rawRows = await parseLeadFileRaw(buffer, filename);
  const mapping = suggestMapping(getHeadersFromRows(rawRows).map(h => h.original));
  return mapRawRows(rawRows, mapping);
}

export async function importLeads({ userId, filename, rows }) {
  return tx(async client => {
    const batch = await client.query('INSERT INTO import_batches(user_id,filename,rows_total) VALUES($1,$2,$3) RETURNING *', [userId, filename, rows.length]);
    let imported = 0, updated = 0;
    const errors = [];
    const refRes = await client.query("SELECT COALESCE(MAX((regexp_match(reference_number, 'VGPL([0-9]+)'))[1]::int),0) AS max FROM leads WHERE reference_number ~ '^VGPL[0-9]+$'");
    let counter = Number(refRes.rows[0].max || 0);
    for (const [index, row] of rows.entries()) {
      try {
        if (!row.company_name) throw new Error('Missing company_name/organisation');
        const existing = row.email ? (await client.query('SELECT id FROM leads WHERE lower(email)=lower($1) LIMIT 1', [row.email])).rows[0] : null;
        if (existing) {
          await client.query(`UPDATE leads SET company_name=COALESCE($1,company_name), abn=COALESCE($2,abn), contact_first_name=$3, contact_last_name=$4, job_title=COALESCE($5,job_title), phone=COALESCE($6,phone), phone_secondary=COALESCE($7,phone_secondary), address=$8, suburb=$9, state=COALESCE($10,state), postcode=$11, source=COALESCE($12,source), expected_amount=NULLIF($13,'')::numeric, donation_tier=$14, revenue_band=COALESCE($15,revenue_band), industry=COALESCE($16,industry), custom_fields=custom_fields || $17::jsonb, updated_at=now() WHERE id=$18`, [row.company_name, row.abn || null, row.contact_first_name || null, row.contact_last_name || null, row.job_title || null, row.phone || null, row.phone_secondary || null, row.address || null, row.suburb || null, row.state || null, row.postcode || null, row.source || 'import', row.expected_amount || '', row.donation_tier || null, row.revenue_band || null, row.industry || null, JSON.stringify(row.custom_fields || {}), existing.id]);
          updated++;
        } else {
          counter++;
          await client.query(`INSERT INTO leads(reference_number,company_name,abn,contact_first_name,contact_last_name,job_title,email,phone,phone_secondary,address,suburb,state,postcode,source,expected_amount,donation_tier,revenue_band,industry,custom_fields,assigned_to) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12,'WA'),$13,COALESCE($14,'import'),NULLIF($15,'')::numeric,$16,$17,$18,$19::jsonb,$20)`, [nextRef(counter), row.company_name, row.abn || null, row.contact_first_name || null, row.contact_last_name || null, row.job_title || null, row.email || null, row.phone || null, row.phone_secondary || null, row.address || null, row.suburb || null, row.state || null, row.postcode || null, row.source || 'import', row.expected_amount || '', row.donation_tier || null, row.revenue_band || null, row.industry || null, JSON.stringify(row.custom_fields || {}), userId]);
          imported++;
        }
      } catch (error) { errors.push({ row: index + 2, error: error.message }); }
    }
    await client.query('UPDATE import_batches SET rows_imported=$1, rows_updated=$2, errors=$3 WHERE id=$4', [imported, updated, JSON.stringify(errors), batch.rows[0].id]);
    return { imported, updated, errors, total: rows.length };
  });
}
