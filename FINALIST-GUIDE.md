# Hackwarts offline finalist release

Use this guide for ZIP 12 with migration 009. Earlier developer reports and email guides describe the previous workflow. The original archive and live database have not been changed.

## Event flow

1. Use Unstop for initial registration and selection. WhatsApp and the qualification process remain outside this build. Send the private register.html address to shortlisted leaders. No Unstop redirect is required.
2. The leader registers the whole team once. The website displays a reference immediately. The backend approves the registration automatically, creates one pass per participant and queues one email addressed to the leader. No separate confirmation or selection email is generated for these registrations.
3. Leaders distribute the individual PDFs privately. Each QR contains just the pass code. The pass should be checked against a college ID.
4. In Council use Teams & Passes to review registrations and download individual passes. Use Cancel for an ineligible team. Cancellation invalidates active codes and stops pending packs. It cannot retract a message already in flight. Inform the leader separately. Old registrations are not automatically converted.

## Start safely

Extract to a fresh directory. Keep the old deployment and take a database backup before migration. Restore the existing private backend environment and SSL certificate configuration outside public assets. No credentials or certificate files are provided. Keep the existing Supabase Auth, database, CORS and session settings. Use Node 22.12 or newer. From the extracted project root in PowerShell run

```powershell
Set-Location backend
npm.cmd ci
$env:FINALIST_MODE="true"
$env:EMAIL_MODE="mock"
$env:EMAIL_WORKER_ENABLED="false"
npm.cmd test
npm.cmd run db:status
npm.cmd run db:migrate
npm.cmd run db:status
npm.cmd start
```

Run migration on staging first. Check migrations 001 through 009 are applied with matching checksums. Use one server on port 5000. Visit http://localhost:5000/api/ready, /register.html and /admin. Configure live hosting with HTTPS and a persistent backend worker.

The original seeded 30 January cutoff would close before offline invites. Migration 009 moves only that default for the original event to 12 February 2027 at 23:59 IST. Check the actual deadline in event settings before distributing invitations. Keep Registrations Open off until ready. Finalist mode is on by default outside tests. Keep it on with this UI.

## Optional shortlist

The shared URL alone does not restrict access. Without a roster, anyone with the URL can submit a team and receive valid passes if mail is enabled. Before sharing the URL, preferably export the shortlisted teams and map the columns to the supplied finalist-roster.example.csv. One row per team. Store the UTF-8 CSV privately outside the site. Set FINALIST_CSV to its absolute path on the backend and restart. Team name and leader email must match the same row, ignoring case and surrounding spaces. This checks the supplied details, not mailbox ownership. A missing configured file blocks new submissions. The roster does not revoke earlier passes.

## Mail setup and timing

For a split deployment, build from the repository root with `npm --prefix backend ci`
and run `npm --prefix backend start` so the server can serve the Council and public assets.
Set CORS_ORIGINS to the exact HTTPS origin. Verify /api/ready and /admin before inviting teams.

For a real release, set EMAIL_MODE=gmail, GMAIL_QUEUE_ONLY=true and
EMAIL_WORKER_ENABLED=false on the web host. Omit GMAIL_APP_PASSWORD there.
Set PASS_RELEASE_AT and REPORTING_INSTRUCTIONS on that host before registration.
Use the settings below on a trusted worker connected to the same database,
with GMAIL_QUEUE_ONLY=false. Keep that worker online while sending.
Review pending Gmail jobs before starting it. Check-in itself sends no mail.

Keep mock mode for practice. To simulate processing set EMAIL_WORKER_ENABLED=true and restart in mock mode. Nothing goes to an inbox. Mock jobs stay mock even after switching providers.

Before accepting real registrations, configure these private server variables. Use a Gmail account that supports app passwords. Never put secrets in frontend JS, Git, screenshots or chat.

```dotenv
FINALIST_MODE=true
EMAIL_MODE=gmail
GMAIL_USER=your-society-address@gmail.com
GMAIL_APP_PASSWORD=replace-with-app-password
GMAIL_DAILY_LIMIT=150
EMAIL_WORKER_ENABLED=true
PASS_RELEASE_AT=2027-02-01T10:00:00+05:30
REPORTING_INSTRUCTIONS=Follow the reporting time and gate instructions in your organizer invitation.
```

The date is an example within the 7–14 day window. Set it before registrations. Omit it for immediate processing. Each pack becomes due at the later of registration and the release time. Changing the variable does not reschedule existing jobs. With Gmail mode and the worker disabled, real jobs wait until the worker starts. Review the queue first. Owl Post replies are separate and share the sending budget.

The default budget permits 150 Gmail attempts per rolling 24 hours including replies. This is an application limit, not a provider guarantee. For 350–450 finalists in teams of 3–5, allow for 70–150 packs and additional inquiry traffic. Excess jobs wait. A Gmail submission is reserved once to prevent duplicate sends after network interruptions. If acceptance is uncertain, check Gmail Sent and the queue, then manually send missing PDFs to the verified leader only. Provider acceptance does not prove inbox delivery. Run one controlled real inbox test before launch and verify all PDFs, dates, formatting and recipient.

## Check-in desk

Use an authenticated Council account on HTTPS. Open Check-in and allow camera access. Scan the QR or type its identifier, match the name and team to the student's ID, then confirm. Duplicate scans show the existing arrival. Cancellation removes the team from the active roster. Attendance counts are per person and per complete team in Check-in. Historical whole-team check-ins remain separate. The roster refreshes every 30 seconds while visible. Export all CSV includes active finalists and arrival times. Keep exports private. The desk needs network access. Bring a private roster backup for outages.

## Verification scope

Local PostgreSQL tests used a disposable database and the restricted application role. Checks covered repeated submissions, one three-PDF pack to a simulated Gmail transport, worker mode isolation, simultaneous scans, revocation, anonymous refusal, CSV mismatch and match, and a five-member scheduled registration. Chrome read the PDF QR using a simulated camera and exercised the mobile UI with mocked admin responses. Before event use verify real Gmail, hosted Supabase access, a physical phone and printed pass, and expected concurrent traffic. No real delivery, production migration, deployment or load test was performed.
