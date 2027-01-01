# Local subscription → vendor portal (QA stack)

Use this flow to test payment success, credential email, and **Open Vendor Dashboard** before deploying the website worker to QA.

## Prerequisites

1. **Node 20+**, repo dependencies: `npm ci`
2. **`.dev.vars`** (not committed) with at least:
   - `KAR_LOOKUP_API_KEY` — QA public identity API key
   - `QA_WEBSITE_PAYMENT_KEY` / `WEBSITE_PAYMENT_KEY` — QA payment-service website key
   - `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — if testing Google signup
3. **Wrangler login** or `CLOUDFLARE_API_TOKEN` so local D1 can use **`remote: true`** (session handoffs must be visible to QA vendor).
4. **QA vendor app** (optional but recommended for full dashboard test):
   - Run the KARSTATION vendor frontend locally, or use **https://qa.vendor.karstation.com**
   - It redeems handoffs from the website worker (`SESSION_APP_ORIGIN` → QA vendor origin).

## Start the website locally

```powershell
cd "c:\Users\yohan\OneDrive\Documents\workspace\KS web code"
python -m scripts.package_worker
npm run dev:api    # http://127.0.0.1:8787
npm run dev        # http://127.0.0.1:5173
```

Hard-refresh **http://127.0.0.1:5173/** after worker changes.

## Happy-path test

1. Open **http://127.0.0.1:5173/account/signup/?open=1** (demo checkout uses real QA APIs when `account-links.json` login fields are empty).
2. **Sign up with credentials** (password 15–72 chars). The worker stores a short-lived sealed password cookie for post-payment provisioning.
3. Complete plan → company/contact → pay via QA Paycorp (returns to  
   `http://127.0.0.1:5173/account/payment-success/?payment=success`).
4. On the success page, wait for **Subscription payment complete** (calls `POST /api/subscription/complete-return`).
5. Click **Open Vendor Dashboard** — should redirect to  
   `https://qa.vendor.karstation.com/session?handoff=…&next=/app/dashboard`.

## Quick API checks (same browser session)

After payment success, in DevTools → Network:

| Call | Expect |
|------|--------|
| `POST /api/subscription/complete-return` | `credentialsEmailed: true`, `provisioned: true`, optional `sessionUrl` |
| `POST /api/subscription/portal` with body `{ "email": "you@example.com" }` | `200` + `sessionUrl` (not “Subscribe before…”) |

## Password in the credentials email

The website worker sends the **signup password** to QA identity on  
`POST …/website-subscription-provision` as `password` (with `afterPayment: true`) when the sealed signup cookie is still present.

**QA identity service** must accept that field and include it in the credential email instead of generating a random password. Deploy identity changes to QA before expecting the email body to match.

## Deploy website changes to QA

```powershell
python -m scripts.package_worker
npx wrangler deploy --env qa
```

Confirm `wrangler.jsonc` QA env still has `SESSION_APP_ORIGIN: https://qa.vendor.karstation.com` and remote D1 / secrets match your QA project.

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| “Subscribe before opening the vendor portal” | D1 row not `subscribed = 1` or email not sent on portal request — use dashboard button after complete-return; pass email in portal POST body (fixed in current worker). |
| Success UI but no email | `credentialsEmailed: false` from identity provision — check Wrangler logs, QA identity mail, and provision API response. |
| `POST …/session-handoff` **401** on workers.dev | Handoff was created in **local** D1 (`dev:api:local-db`) but QA vendor redeems on **workers.dev** — use `npm run dev:stack:qa` (default `dev:api` + remote D1), not `KARSTATION_LOCAL_D1=1`, unless Google is also proxied to the QA worker. |
| Handoff expired on vendor | Local D1 not `remote: true`, or handoff older than TTL — retry portal open; ensure remote D1 has `human_settings.pepper`. |
| Wrong password in email | Identity still ignoring `password` on provision — deploy identity API update on QA. |