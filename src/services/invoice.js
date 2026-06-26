import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { nanoid } from 'nanoid';

export function invoiceNumber(referenceNumber) {
  return `${referenceNumber}-INV-${new Date().getFullYear()}-${nanoid(5).toUpperCase()}`;
}

export function receiptNumber(referenceNumber) {
  return `${referenceNumber}-RCT-${new Date().getFullYear()}-${nanoid(5).toUpperCase()}`;
}

export async function createInvoicePdf({ invoice, lead, documentType = 'invoice', paymentReference = '', receiptNumber = '' }) {
  const dir = path.join(process.cwd(), 'storage', 'invoices');
  fs.mkdirSync(dir, { recursive: true });
  const filePrefix = documentType === 'receipt' ? (receiptNumber || `${invoice.invoice_number}-receipt`) : invoice.invoice_number;
  const file = path.join(dir, `${filePrefix}.pdf`);
  const doc = new PDFDocument({ margin: 50 });
  const stream = fs.createWriteStream(file);
  doc.pipe(stream);
  const headerTop = 50;

  try {
    const logoRes = await fetch('https://assets.cdn.thewebconsole.com/S3WEB4802/images/NCF-logo.jpg');
    if (logoRes.ok) {
      const logoBuffer = Buffer.from(await logoRes.arrayBuffer());
      const logoWidth = 150;
      const logoHeight = 56;
      const logoX = doc.page.width - doc.page.margins.right - logoWidth;
      doc.image(logoBuffer, logoX, headerTop, { fit: [logoWidth, logoHeight] });
    }
  } catch {
    // If logo fetch fails, continue rendering invoice without blocking users.
  }

  doc.fontSize(20).text(process.env.NCF_NAME || 'National Cancer Foundation Ltd', 50, headerTop, { width: 330 });
  doc.moveDown(0.4).fontSize(10).text(`ABN: ${process.env.NCF_ABN || 'ADD ABN'}`);
  doc.text(process.env.NCF_ADDRESS || 'ADD REGISTERED ADDRESS');
  doc.text(`${process.env.NCF_PHONE || ''} ${process.env.NCF_EMAIL || ''}`);
  doc.moveDown(2).fontSize(18).text(documentType === 'receipt' ? 'Donation Receipt' : 'Donation Invoice');
  doc.fontSize(11).text(`Invoice: ${invoice.invoice_number}`);
  if (documentType === 'receipt' && receiptNumber) doc.text(`Receipt: ${receiptNumber}`);
  doc.text(`Lead reference: ${lead.reference_number}`);
  doc.text(`Date: ${new Date(invoice.created_at || Date.now()).toLocaleDateString('en-AU')}`);
  doc.moveDown().text(`Bill to: ${lead.company_name}`);
  if (lead.abn) doc.text(`ABN: ${lead.abn}`);
  doc.text([lead.contact_first_name, lead.contact_last_name].filter(Boolean).join(' '));
  doc.text(lead.email || '');
  doc.moveDown(2).fontSize(12).text('Description', 50, doc.y, { continued: true }).text('Amount', 430);
  doc.moveTo(50, doc.y + 6).lineTo(540, doc.y + 6).stroke();
  doc.moveDown().text('Donation: WA Founding Business Supporters Against Cancer', 50, doc.y, { continued: true }).text(`$${Number(invoice.amount).toFixed(2)}`, 430);
  doc.moveDown(2).fontSize(14).text(`Total: $${Number(invoice.amount).toFixed(2)}`, { align: 'right' });

  if (documentType === 'invoice' && !invoice.payway_reference && !paymentReference) {
    doc.moveDown(1.8).fontSize(11).text('Payment details', 50, doc.y, { underline: true });
    doc.fontSize(10)
      .text('Bank: Westpac')
      .text('Account Name: NATIONAL CANCER FND')
      .text('BSB Number: 035-044')
      .text('Account Number: 211790')
      .text(`Payment Reference: ${invoice.invoice_number}`);
  }

  if (documentType === 'receipt') {
    doc.moveDown(1.2).fontSize(10).text(`Payment reference: ${paymentReference || invoice.payway_reference || 'N/A'}`);
  }

  doc.moveDown(1.8).fontSize(10).text('National Cancer Foundation Ltd is a registered Deductible Gift Recipient (DGR) in Australia. Donations of $2 or more may be tax deductible.');
  doc.text('Please retain this document for your records.');
  doc.end();
  await new Promise((resolve, reject) => { stream.on('finish', resolve); stream.on('error', reject); });
  return file;
}
