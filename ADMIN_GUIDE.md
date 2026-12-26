# Organizer Operations Guide (`/admin`)

## Accessing the Council Portal

- **Homepage footer shortcut**: Click **Admin Council** in the homepage footer (or visit `/admin` directly; `X-Robots-Tag: noindex, nofollow`).
- **Local unified runtime**: `http://localhost:5000/admin`
- **Production**: `https://<your-frontend-domain>/admin` (with `cleanUrls: true` via `vercel.json`)

## Role Architecture (`super_admin` Only)

- **`super_admin`** (single supported administrative role): Every authorized organizer receives equal full administrative authority across dashboard stats, team inspection, review remarks, shortlisting (`submitted -> shortlisted`), final approval/rejection (`shortlisted -> approved | rejected`), cancellation, check-in (`approved -> checked_in`), participant typo edits, PDF entry passes, CSV exports, Owl Post replies, email queue retries, event open/close & team-size controls (`3–5`), track toggles, organizer provisioning, and audit log inspection.
- Previous `coordinator` and `reviewer` roles are disabled and cannot be assigned.
- There is **no hardcoded limit** on the number of active Super Admin accounts; the last active Super Admin cannot be deactivated.
- Exceptional terminal-state overrides and `hackwarts.override_admin_id` session overrides are disabled.

## Provisioning Additional Super Admins

Every organizer must first have an individual account in **Supabase Authentication** (do not share credentials or enable public admin signup):
1. Create the team member's user in **Supabase Dashboard -> Authentication -> Users** and copy their User UUID.
2. Either:
   - Sign in to `/admin` as an existing active Super Admin -> open **Organizers** -> enter **Supabase Auth User UUID**, **Email**, and **Display Name** (role is fixed to **Super Admin**) -> click **Provision Super Admin**, **OR**
   - Run locally from `backend/`: `node src/scripts/create-organizer.js --id "<USER_UUID>" --email "<EMAIL>" --name "<DISPLAY_NAME>"`.

## Standard Workflow

1. Review incoming `submitted` teams under **Teams & Passes**. Record notes in **Review Remarks** and click **Shortlist** (queues shortlisting notification).
2. After Round 1 evaluation, open a `shortlisted` team and click **Approve** (confirm prompt required). The backend atomically marks the team `approved`, creates unique `HWP27-...` passes for all 3–5 members, and queues the leader approval mail + individual PDF pass emails.
3. Click **PDF Pass** next to any approved member to preview or download their official entry pass.
4. If an approved team withdraws or is cancelled, click **Cancel** (confirm prompt required); all passes are immediately invalidated (`409 PASS_INVALIDATED` if accessed later) and cancellation notification is queued.
5. Under **Owl Post**, reply externally via official organizer email first, then click **Confirm & Mark Replied** with a brief reply confirmation note.
