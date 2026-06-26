export function leadName(lead) {
  return [lead.contact_first_name, lead.contact_last_name].filter(Boolean).join(' ') || lead.company_name;
}

export function mergeTemplate(template, lead, extras = {}) {
  const values = {
    ncfName: process.env.NCF_NAME || 'National Cancer Foundation Ltd',
    ncfAbn: process.env.NCF_ABN || 'ADD ABN',
    ncfAddress: process.env.NCF_ADDRESS || 'ADD REGISTERED ADDRESS',
    ncfPhone: process.env.NCF_PHONE || 'ADD PHONE',
    ncfEmail: process.env.NCF_EMAIL || 'ADD EMAIL',
    ncfWebsite: process.env.NCF_WEBSITE || '#',
    campaignName: process.env.CAMPAIGN_NAME || 'Founding Business Supporters Against Cancer - Western Australia EOFY Initiative',
    senderName: 'NCF Team',
    senderCompany: process.env.NCF_NAME || 'National Cancer Foundation Ltd',
    bankName: 'Westpac',
    bankAccountName: 'NATIONAL CANCER FND',
    bankBsb: '035-044',
    bankAccountNumber: '211790',
    leadReference: lead.reference_number,
    companyName: lead.company_name || '',
    companyAbn: lead.abn || '',
    firstName: lead.contact_first_name || 'there',
    lastName: lead.contact_last_name || '',
    contactName: leadName(lead),
    email: lead.email || '',
    phone: lead.phone || '',
    donationTier: lead.donation_tier || '',
    expectedAmount: lead.expected_amount || '',
    ...extras
  };
  return template.replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g, (_, key) => values[key] ?? '');
}
