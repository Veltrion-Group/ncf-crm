import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';

const LOCAL_LOGO_PATH = path.join(process.cwd(), 'public', 'images', 'ncf-logo.jpg');

function ensureSpace(doc, neededHeight = 120) {
  if (doc.y + neededHeight > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
  }
}

function drawSectionTitle(doc, title) {
  ensureSpace(doc, 60);
  doc.x = doc.page.margins.left;
  doc.moveDown(1.1);
  doc.font('Helvetica-Bold').fontSize(15).fillColor('#0f2d4a').text(title);
  doc.moveDown(0.25);
  doc.x = doc.page.margins.left;
  doc.fillColor('#17202a').font('Helvetica').fontSize(11);
}

function bullet(doc, text) {
  doc.x = doc.page.margins.left;
  doc.text(`• ${text}`, { indent: 14, paragraphGap: 4 });
}

function drawTierCard(doc, { title, amount, description, fill, border }) {
  const cardX = 50;
  const cardW = 495;
  const cardY = doc.y;
  const cardH = 96;
  ensureSpace(doc, cardH + 14);

  const y = doc.y;
  doc.save();
  doc.roundedRect(cardX, y, cardW, cardH, 8).fillAndStroke(fill, border);
  doc.restore();

  doc.font('Helvetica-Bold').fontSize(12).fillColor('#0f2d4a').text(title, cardX + 14, y + 14, { width: 340 });
  doc.font('Helvetica-Bold').fontSize(13).fillColor('#0f2d4a').text(amount, cardX + 372, y + 14, { width: 110, align: 'right' });
  doc.font('Helvetica').fontSize(10).fillColor('#1e293b').text(description, cardX + 14, y + 38, { width: 365 });

  doc.font('Helvetica-Bold').fontSize(9).fillColor('#334155').text('Preferred', cardX + 396, y + 48, { width: 90, align: 'right' });
  doc.font('Helvetica').fontSize(10).fillColor('#334155').text('Level:', cardX + 406, y + 62, { width: 40, align: 'left' });
  doc.roundedRect(cardX + 447, y + 60, 34, 18, 4).strokeColor(border).lineWidth(1).stroke();

  doc.y = y + cardH + 12;
  doc.x = cardX;
}

export async function createProposalPdf({ lead }) {
  const dir = path.join(process.cwd(), 'storage', 'proposals');
  fs.mkdirSync(dir, { recursive: true });
  const fileName = `${lead.reference_number}-proposal.pdf`;
  const filePath = path.join(dir, fileName);

  const doc = new PDFDocument({ margin: 50, size: 'A4' });
  const stream = fs.createWriteStream(filePath);
  doc.pipe(stream);

  if (fs.existsSync(LOCAL_LOGO_PATH)) {
    doc.image(LOCAL_LOGO_PATH, 50, 40, { fit: [120, 90] });
  }

  const headerX = 185;
  const headerY = 50;
  const headerWidth = 350;
  const mainTitle = 'FOUNDING BUSINESS SUPPORTERS AGAINST CANCER';
  const subTitle = 'Western Australia EOFY Initiative';

  doc.font('Helvetica-Bold').fontSize(22).fillColor('#0f2d4a').text(mainTitle, headerX, headerY, { width: headerWidth });
  const mainTitleHeight = doc.heightOfString(mainTitle, { width: headerWidth });
  const subtitleY = headerY + mainTitleHeight + 6;
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#17202a').text(subTitle, headerX, subtitleY, { width: headerWidth });

  const dividerY = subtitleY + 32;
  doc.moveTo(50, dividerY).lineTo(545, dividerY).strokeColor('#cbd5e1').lineWidth(1).stroke();
  doc.y = dividerY + 14;

  doc.font('Helvetica').fontSize(11).fillColor('#17202a');
  doc.x = doc.page.margins.left;
  doc.text(`Prepared for: ${lead.company_name}`);
  doc.text(`Lead Reference: ${lead.reference_number}`);
  doc.text(`Date: ${new Date().toLocaleDateString('en-AU')}`);

  drawSectionTitle(doc, 'Building a Stronger Future for Australians Affected by Cancer');
  doc.text('National Cancer Foundation is proud to launch its first dedicated corporate supporter initiative in Western Australia.');
  doc.moveDown(0.3);
  doc.text('As we approach the end of the financial year, we are inviting a select group of Western Australian businesses to become Founding Business Supporters and help establish a long-term program supporting Australians affected by cancer.');

  drawSectionTitle(doc, 'About National Cancer Foundation');
  doc.text('National Cancer Foundation is an Australian charitable organisation dedicated to reducing the impact of cancer through education, support, research, and practical assistance.');
  doc.moveDown(0.4);
  bullet(doc, 'Increasing public awareness and understanding of cancer prevention, treatment, and risk reduction.');
  bullet(doc, 'Providing accommodation assistance for patients and families required to travel for treatment.');
  bullet(doc, 'Supporting cancer research aimed at improving prevention, diagnosis, and treatment outcomes.');
  bullet(doc, 'Providing financial assistance to individuals and families affected by cancer.');
  bullet(doc, 'Funding equipment used in cancer research, diagnosis, and treatment.');

  drawSectionTitle(doc, 'The Impact of Your Support');
  bullet(doc, 'Patient accommodation support for people receiving treatment away from home.');
  bullet(doc, 'Financial assistance for families affected by cancer.');
  bullet(doc, 'Community education focused on prevention and early detection.');
  bullet(doc, 'Cancer research support to improve outcomes.');
  bullet(doc, 'Medical equipment for diagnosis, treatment, and research.');

  ensureSpace(doc, 250);

  drawSectionTitle(doc, 'Founding Supporter Opportunities');
  doc.font('Helvetica').fontSize(10).fillColor('#334155').text('Please review and choose the support level most suitable for your business this financial year.');
  doc.moveDown(0.35);
  drawTierCard(doc, {
    title: 'Community Supporter',
    amount: '$1,000',
    description: 'A meaningful contribution while joining the initiative as a Founding Business Partner.',
    fill: '#fff7ed',
    border: '#fdba74'
  });
  drawTierCard(doc, {
    title: 'Business Supporter',
    amount: '$2,500',
    description: 'Additional support for National Cancer Foundation programs and strong community impact.',
    fill: '#f8fafc',
    border: '#cbd5e1'
  });
  drawTierCard(doc, {
    title: 'Major Supporter',
    amount: '$5,000',
    description: 'Supports significant program delivery and positions your organisation as a leading supporter.',
    fill: '#fffbeb',
    border: '#fcd34d'
  });
  drawTierCard(doc, {
    title: 'Principal Supporter',
    amount: '$10,000+',
    description: 'A substantial contribution toward supporting Australians affected by cancer.',
    fill: '#f5f3ff',
    border: '#c4b5fd'
  });

  doc.moveDown(0.3);
  doc.x = doc.page.margins.left;
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f2d4a').text('Preferred Supporter Level: ____________________');
  doc.moveDown(0.2);
  doc.x = doc.page.margins.left;
  doc.font('Helvetica').fontSize(10).fillColor('#334155').text('Reply to this email with your preferred level and we will issue your supporter invoice immediately.');

  drawSectionTitle(doc, 'Founding Supporter Recognition');
  bullet(doc, 'Recognition as a Western Australia Founding Business Supporter.');
  bullet(doc, 'Certificate of Appreciation from National Cancer Foundation.');
  bullet(doc, 'Digital supporter badge for websites, email signatures, and social media.');
  bullet(doc, 'Inclusion in campaign acknowledgements and impact reporting.');
  bullet(doc, 'Updates demonstrating campaign impact and funds raised.');

  drawSectionTitle(doc, 'Next Step');
  doc.text('We invite your organisation to join this limited EOFY founding group and help create meaningful change for Australians affected by cancer.');
  doc.moveDown(0.5);
  doc.text('For further information or to confirm your support level, please contact your National Cancer Foundation representative.');

  doc.moveDown(1.2);
  doc.x = doc.page.margins.left;
  doc.fontSize(9).fillColor('#64748b').text(`${process.env.NCF_NAME || 'National Cancer Foundation Ltd'} | ABN ${process.env.NCF_ABN || 'ADD ABN'} | ${process.env.NCF_EMAIL || ''}`);

  doc.end();
  await new Promise((resolve, reject) => {
    stream.on('finish', resolve);
    stream.on('error', reject);
  });

  return filePath;
}
