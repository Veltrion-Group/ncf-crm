# NCF Veltrion Simple CRM

EJS/Express CRM for Byron Joshua Rix and Veltrion Group acting on behalf of National Cancer Foundation Ltd.

## Features

- Salesperson login with PostgreSQL-backed sessions
- Leads/opportunities list and individual lead pages
- Automatic lead references starting with `VGPL` such as `VGPL000001`
- Timestamped call notes, outcome tracking, and next follow-up date
- Editable HTML email templates before sending
- Amazon SES v2 raw MIME email sending, including invoice attachments
- Donation invoice PDF generation with NCF details from `.env`
- PayWay payment adapter for tokenised payments taken over the phone
- CSV/XLS/XLSX lead import with database merge by email
- Unknown import columns preserved in `custom_fields` JSONB
- Local PostgreSQL now, production-ready DATABASE_URL switch to Amazon RDS later

## Local setup

1. Install Node.js 22+ and PostgreSQL 16+.
2. Create a database:

```bash
createdb ncf_crm
```

3. Configure environment:

```bash
cp .env.example .env
```

4. Install dependencies and initialise the database:

```bash
npm install
npm run db:init
npm run seed
npm start
```

Open `http://localhost:3000` and login with `CRM_ADMIN_EMAIL` / `CRM_ADMIN_PASSWORD` from `.env`.

## Production / Amazon RDS migration

The app uses the `pg` PostgreSQL driver and supports either `DATABASE_URL` or explicit DB env vars.

For Amazon RDS, set these in `.env` (or your deployment environment):

- `DB_HOST` (RDS endpoint)
- `DB_PORT` (usually `5432`)
- `DB_NAME`
- `DB_USER` (master username or app user)
- `DB_PASSWORD`
- `DATABASE_SSL=true`
- Optional: `DB_SSL_REJECT_UNAUTHORIZED=false` if you are not supplying a trusted CA chain in your runtime

Then run:

```bash
npm run db:init
npm run seed
```

This initialises schema/tables on RDS and creates seed/admin data if configured.

## SES requirements

Verify the sending identity/domain in Amazon SES before live sending. Attachments are sent using raw MIME email via SES v2.

## PayWay requirements

The CRM intentionally does **not** store card details. For phone payments, use PayWay tokenisation/hosted fields to create a single-use token, then submit that token to the CRM. Configure `PAYWAY_SECRET_KEY`, `PAYWAY_MERCHANT_ID`, and `PAYWAY_BASE_URL` in `.env`. Confirm your exact PayWay module and endpoint with your PayWay facility before going live.

## Lead import columns

Recognised columns include:

- company, company_name, organisation, business
- first_name, contact_first_name
- last_name, contact_last_name
- email
- phone, mobile
- address, suburb, state, postcode
- source
- expected_amount
- donation_tier

Existing leads are merged by email. New leads receive the next VGPL reference number.

## Campaign content included

The templates include language from the WA EOFY Founding Business Supporters Against Cancer campaign, including supporter tiers of $1,000, $2,500, $5,000, and $10,000+ and impact areas such as patient accommodation, financial assistance, community education, cancer research, and medical equipment.
