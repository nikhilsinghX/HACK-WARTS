# Transactional Email & PDF Entry Pass Setup (Resend + PostgreSQL Queue)

## 1. Architecture Summary

- **Queue Persistence**: Transactional jobs are written atomically inside PostgreSQL `hackwarts.email_jobs` with unique `idempotency_key` keys so retries or double clicks never send duplicate emails.
- **Worker Lifecycle**: Managed inside `backend/src/server.js` (`createEmailWorker`), polling using `FOR UPDATE SKIP LOCKED`, exponential backoff (`15s`, `30s`, `60s`, ..., capped at `3600s`, max 5 attempts before `dead_letter`), stale processing lock recovery after 300s, and clean shutdown draining.
- **PDF Passes**: Generated on demand in memory using `pdfkit` (`src/services/pdf.service.js`) strictly when `team.status === 'approved'` and `participant_passes.status === 'active'`. Cancelled or withdrawn teams invalidate their passes immediately.

## 2. Development Mode (`EMAIL_MODE=mock`)

By default in development and automated testing, `EMAIL_MODE=mock` logs mock delivery IDs (`mock_<uuid>`) and marks jobs `sent` without making external API calls or spending sending quota.

## 3. Enabling Live Resend Delivery (`EMAIL_MODE=resend`)

1. Create a Resend account and add your custom sending domain (`hacksphere` / event domain) in **Resend → Domains**.
2. Publish the required **SPF (`TXT`)**, **DKIM (`TXT`)**, and optional **DMARC (`TXT`)** DNS records until Resend shows status **Verified**.
3. Generate a sending API key and configure in `backend/.env` (or Render secrets):
   - `EMAIL_MODE=resend`
   - `RESEND_API_KEY=re_...`
   - `RESEND_FROM="Hackwarts Council <notifications@yourdomain.com>"`
4. *(Optional Webhook Delivery Confirmation)*: Register `https://<your-api-host>/api/webhooks/resend` for `email.delivered` and `email.bounced` events and set `RESEND_WEBHOOK_SECRET=whsec_...`. Verified via Svix HMAC-SHA256 headers.

## 4. Expected Volume & Cost Considerations (2,000–3,000 Students)

- **Registration Confirmations**: ~500–800 leader emails (`1` per team).
- **Shortlisting Updates**: ~150–300 leader emails.
- **Final Approval + Individual PDF Passes**: ~150–250 leader approvals + ~600–1,000 individual participant PDF emails (with ~40–60 KB PDF attachment each).
- **Total Event Cycle**: ~1,500–2,500 total emails over the hackathon window. Verify Resend's current free daily/monthly quota (100 emails/day free tier requires upgrading to Resend Pro `$20/month` before bulk approval bursts of >100 participants in a single day).
