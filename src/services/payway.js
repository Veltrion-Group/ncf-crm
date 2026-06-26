export async function chargePayWay({ amount, invoiceNumber, customerName, singleUseToken }) {
  if (!process.env.PAYWAY_SECRET_KEY) {
    throw new Error('PAYWAY_SECRET_KEY is not configured. Use PayWay test credentials before enabling live payments.');
  }
  if (!singleUseToken) {
    throw new Error('Missing PayWay single-use token. Do not send raw card details to this server.');
  }
  const baseUrl = process.env.PAYWAY_BASE_URL || 'https://api.payway.com.au/rest/v1';
  const body = new URLSearchParams({
    singleUseTokenId: singleUseToken,
    transactionType: 'payment',
    principalAmount: Number(amount).toFixed(2),
    currency: 'aud',
    orderNumber: invoiceNumber,
    customerName: customerName || invoiceNumber,
    merchantId: process.env.PAYWAY_MERCHANT_ID || ''
  });
  const response = await fetch(`${baseUrl}/transactions`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${process.env.PAYWAY_SECRET_KEY}:`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body
  });
  const text = await response.text();
  let payload;
  try { payload = JSON.parse(text); } catch { payload = { raw: text }; }
  if (!response.ok) {
    const message = payload.message || payload.error || `PayWay payment failed with HTTP ${response.status}`;
    const error = new Error(message);
    error.payload = payload;
    throw error;
  }
  return payload;
}
