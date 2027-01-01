import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const vars = Object.fromEntries(
  (await readFile(join(ROOT, '.dev.vars'), 'utf8')).split(/\r?\n/)
    .filter(line => line.trim() && !line.startsWith('#'))
    .map(line => {
      const i = line.indexOf('=');
      return [line.slice(0, i), line.slice(i + 1)];
    }),
);

const key = vars.QA_WEBSITE_PAYMENT_KEY || vars.WEBSITE_PAYMENT_KEY;
const body = {
  vendorId: '00000000-0000-0000-0000-000000000001',
  email: 'probe-checkout@example.com',
  amountUsd: 1,
  successUrl: 'http://127.0.0.1:5173/account/payment-success/',
};

const response = await fetch(
  'https://qa.vendor.karstation.com/api/v1/payment-service/payments/website-checkout',
  {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Website-Payment-Key': key,
    },
    body: JSON.stringify(body),
  },
);
const text = await response.text();
await writeFile(
  join(ROOT, '.qa-checkout-probe.txt'),
  `status=${response.status}\n${text.slice(0, 2000)}\n`,
);
console.log('Wrote .qa-checkout-probe.txt');