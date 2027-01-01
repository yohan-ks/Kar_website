/**
 * Merge QA payment/identity settings from KARSTATION_Website_v199 into this site's .dev.vars.
 * Preserves GOOGLE_* and local-only overrides already in .dev.vars.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const V199_CONFIG = join(ROOT, '..', 'KARSTATION_Website_v199', 'website', 'cpanel-api', 'config.php');
const DEV_VARS = join(ROOT, '.dev.vars');

const PHP_KEYS = [
  'KAR_LOOKUP_API_KEY',
  'PAYMENT_SERVICE_URL',
  'WEBSITE_PAYMENT_KEY',
  'SUBSCRIPTION_CHECKOUT_VENDOR_ID',
];

function parsePhpConfig(text) {
  const out = Object.create(null);
  for (const key of PHP_KEYS) {
    const m = text.match(new RegExp(`'${key}'\\s*=>\\s*"([^"]*)"`, 's'))
      || text.match(new RegExp(`'${key}'\\s*=>\\s*'([^']*)'`, 's'));
    if (m) out[key] = m[1];
  }
  return out;
}

function parseDevVars(text) {
  const out = Object.create(null);
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

const php = await readFile(V199_CONFIG, 'utf8');
const phpVals = parsePhpConfig(php);
let current = Object.create(null);
try {
  current = parseDevVars(await readFile(DEV_VARS, 'utf8'));
} catch {
  /* start fresh */
}

const preserve = new Set(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']);
const merged = { ...current };
for (const key of PHP_KEYS) {
  const value = phpVals[key];
  if (value === undefined || value === '' || preserve.has(key)) continue;
  merged[key] = value;
}
if (phpVals.WEBSITE_PAYMENT_KEY) {
  merged.QA_WEBSITE_PAYMENT_KEY = phpVals.WEBSITE_PAYMENT_KEY;
}

const lines = [
  '# Synced in part from KARSTATION_Website_v199/cpanel-api/config.php — re-run: node scripts/sync-payment-from-v199.mjs',
  `WEBSITE_PAYMENT_KEY=${merged.WEBSITE_PAYMENT_KEY || ''}`,
  `QA_WEBSITE_PAYMENT_KEY=${merged.QA_WEBSITE_PAYMENT_KEY || merged.WEBSITE_PAYMENT_KEY || ''}`,
  `GOOGLE_CLIENT_ID=${merged.GOOGLE_CLIENT_ID || ''}`,
  `GOOGLE_CLIENT_SECRET=${merged.GOOGLE_CLIENT_SECRET || ''}`,
  `KAR_LOOKUP_API_KEY=${merged.KAR_LOOKUP_API_KEY || ''}`,
];
if (merged.SUBSCRIPTION_CHECKOUT_VENDOR_ID) {
  lines.push(`SUBSCRIPTION_CHECKOUT_VENDOR_ID=${merged.SUBSCRIPTION_CHECKOUT_VENDOR_ID}`);
}

await writeFile(DEV_VARS, `${lines.join('\n')}\n`);
console.log(`Updated ${DEV_VARS} with QA payment key and lookup settings from v199.`);