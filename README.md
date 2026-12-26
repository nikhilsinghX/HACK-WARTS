> **Offline finalist release**  Read [FINALIST-GUIDE.md](FINALIST-GUIDE.md) first. Older guides describe the previous selection and mail flow.

# Hackwarts — Full-Stack Hackathon Platform

Unified Express.js + PostgreSQL (Supabase) + static dark-academia frontend platform for **Hackwarts** by **HackSphere** (Inderprastha Engineering College, Ghaziabad).

---

## Architecture Overview

- **Public Frontend (`/`)**: Interactive dark-navy & antique-gold website (`index.html`, `about.html`, `event.html`, `legends.html`, `register.html`, `privacy.html`) featuring the wand/quill cursors, spell effects, WebGL volumetric fog, background soundtrack, enchanted ink, Hall of Legends moving portraits, Gringotts vault, Golden Egg, Owl Post confirmation, and multi-step registration.
- **Organizer Council Portal (`/admin`)**: Role-gated dark-academia dashboard (`admin.html`, `css/admin.css`, `js/admin.js`) backed by Supabase Auth + HTTP-only CSRF-protected sessions + RBAC (`super_admin`, `coordinator`, `reviewer`).
- **Backend API & Worker (`backend/`)**: Modular ES Module Express API (`GET /api/health`, `/api/ready`, `/api/event`, `/api/tracks`, `POST /api/registrations`, `POST /api/contact`, `/api/admin/*`) + PostgreSQL persistent email queue + PDFKit personalized entry pass generator + Resend/mock delivery.

---

## Single-Command Local Startup

From the **project root**:

```powershell
Set-Location backend
npm install
Set-Location ..
npm run dev
```

Everything (public frontend, `/admin` dashboard, `/api/*` REST APIs, and managed background email worker) runs on **one port (`5000`)** at `http://localhost:5000`.

---

## Documentation Index

| Document | Purpose |
| --- | --- |
| [DEVELOPMENT_STATUS.md](./DEVELOPMENT_STATUS.md) | Live status and verification log across Phases 1–9 |
| [MASTER_DEVELOPMENT_PROMPT.md](./MASTER_DEVELOPMENT_PROMPT.md) | Authoritative continuation roadmap & execution rules |
| [Hackwarts_Business_Rule_Decisions.md](./Hackwarts_Business_Rule_Decisions.md) | Approved business decisions, lifecycle rules & role matrix |
| [backend/DATABASE_SCHEMA.md](./backend/DATABASE_SCHEMA.md) | PostgreSQL `hackwarts` schema, constraints & ER diagram |
| [API_DOCUMENTATION.md](./API_DOCUMENTATION.md) | Public, Admin, Pass PDF, Email & Webhook API reference |
| [LOCAL_SETUP.md](./LOCAL_SETUP.md) | Windows PowerShell setup & single-command run guide |
| [SUPABASE_SETUP.md](./SUPABASE_SETUP.md) | Supabase pooler, CA TLS, restricted role & Auth guide |
| [EMAIL_SETUP.md](./EMAIL_SETUP.md) | Resend setup, mock dev mode, DNS & PDF pass worker guide |
| [ADMIN_GUIDE.md](./ADMIN_GUIDE.md) | Organizer operations handbook & RBAC permission guide |
| [TESTING_REPORT.md](./TESTING_REPORT.md) | Automated unit, integration, E2E & frontend test summary |
| [SECURITY_REPORT.md](./SECURITY_REPORT.md) | Security architecture, audits, CSRF/XSS/SQLi/CSV controls |
| [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md) | Render + Vercel + Supabase + Resend deployment checklist |
| [FINAL_IMPLEMENTATION_REPORT.md](./FINAL_IMPLEMENTATION_REPORT.md) | Complete end-to-end phase implementation report |
