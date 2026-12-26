# Hackwarts Deployment Preparation Guide (Render + Vercel + Supabase + Resend)

*Note: This repository is prepared for deployment; no live deployment has been executed.*

---

## 1. Render (Backend Web Service + Email Worker)

A starter Blueprint template is provided in [render.yaml](./render.yaml):
- Leave Root Directory blank to include the frontend.
- Build with `npm --prefix backend ci` and start with `npm --prefix backend start`.
- The preview uses mock mail. Mount the database CA and preview roster as secret files
  and supply their absolute paths. Follow [the finalist guide](FINALIST-GUIDE.md)
  for the separate Gmail worker. The Resend instructions apply only to Resend.
- **Health Check Path**: `/api/health`
- **Reverse Proxy**: `app.set("trust proxy", 1)` is explicitly enabled in production (`src/app.js`) so Express rate limiting reads client IPs accurately behind Render's proxy.
- **Required Render Environment Variables**:
  - `NODE_ENV=production`
  - `CORS_ORIGINS=https://your-frontend-domain.vercel.app` (exact origin list, never `*`)
  - `DATABASE_URL` (`hackwarts_app.<project-ref>` session pooler URI — omit `DATABASE_MIGRATION_URL` from the web service)
  - `DATABASE_SSL=true` (and `DATABASE_SSL_CA_PATH` pointing to your mounted/committed public CA certificate path if required by Supabase pooler)
  - `DATABASE_POOL_MAX=5`
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY`
  - `ADMIN_SESSION_SECRET` (`>= 32` random chars)
  - `EMAIL_MODE=resend`, `EMAIL_WORKER_ENABLED=true`, `RESEND_API_KEY`, `RESEND_FROM`, `RESEND_WEBHOOK_SECRET`
- **Free Tier Sleep Limitation**: Render Free web services spin down after ~15 minutes of inactivity. When asleep, the polling email worker pauses until the next inbound HTTP wake-up (which triggers `recoverStaleProcessingJobs` and resumes queued jobs cleanly), and cold starts take ~20–50 seconds. Upgrade to Render Starter (`$7/month`) before event launch for zero-sleep responsiveness.

## 2. Vercel (Frontend Hosting)

- [.vercelignore](./.vercelignore) excludes `backend/`, `package.json`, `.git/`, `**/.env*`, and internal markdown files so Vercel deploys ONLY the static public pages (`*.html`, `css/`, `js/`, `assets/`).
- **Split-Origin vs Same-Origin Auth Cookies**:
  - In local development (`http://localhost:5000`), frontend and backend share the same origin, so `SameSite=Lax` HTTP-only cookies work automatically.
  - If Vercel (`https://hackwarts.vercel.app`) and Render (`https://hackwarts-api.onrender.com`) live on different top-level domains in production:
    - **Recommended Option A (Same-Origin Proxy)**: Add a `vercel.json` rewrite rule proxying `/api/:path*` → `https://hackwarts-api.onrender.com/api/:path*`, keeping `API_BASE_URL` `""` and avoiding cross-site cookie blocking in Safari/Firefox!
    - **Option B (Direct Cross-Origin)**: Configure `window.HACKWARTS_API_BASE = "https://hackwarts-api.onrender.com"` before `js/config.js` / `js/admin.js`, add the Vercel domain to Render `CORS_ORIGINS`, and update admin session cookie `sameSite` to `"None"` (`Secure: true`) or use `Authorization: Bearer` tokens in `admin.js`.

## 3. Supabase Production Checklist

- Review & run Migrations `004_registration_engine.sql` and `005_organizer_and_delivery.sql` (`npm run db:migrate`).
- Verify Supabase Data API remains **Disabled**.
- Keep Free Tier connection pool cap conservative (`DATABASE_POOL_MAX=5`) within Supabase Session Pooler limits.
- Enable scheduled backups / PITR if required before registration launch.

## 4. Resend Production Checklist

- Verify sending domain SPF/DKIM DNS records before switching `EMAIL_MODE=resend`.
- Check daily/monthly sending quotas before bulk-approving hundreds of teams (~3–5 individual pass emails per approved team).
