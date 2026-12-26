# Hackwarts — Business Rule Decisions

Responses to the initial development audit, for Antigravity. These decisions supersede conflicting suggestions in the original master prompt. Continue sequential development under the original execution protocol.

## 1. Registration lifecycle

Add `approved` and `cancelled`. Retain `submitted`, `shortlisted`, `rejected`, `checked_in` and `withdrawn`.

- Normal lifecycle: `submitted → shortlisted → approved → checked_in`.
- Allow rejection from submitted or shortlisted.
- Allow withdrawal and cancellation from appropriate active states (submitted, shortlisted or approved).
- Treat rejected, withdrawn, cancelled and checked_in as terminal by default. Exceptional corrections require explicit authorization and auditing.
- Validate transitions server-side and persist status history.
- Generate official personalized PDF passes only after approval. Invalidate passes upon cancellation or withdrawal.
- Do not implement QR attendance verification at this stage.

## 2. Duplicate participant registration

One normalized email address may belong to only one active team. Active statuses are submitted, shortlisted, approved and checked_in.

A participant may register again after their previous registration is rejected, withdrawn or cancelled, provided registration remains open. Preserve historical records. Enforce this rule at both database and application levels, including concurrent requests and duplicate submissions. Normalize email addresses consistently.

## 3. Organizer roles and permissions

Keep the existing role names.

| Permission | super_admin | coordinator | reviewer |
|---|---|---|---|
| View dashboard and relevant registrations | Yes | Yes | Yes |
| Review team details and record remarks | Yes | Yes | Yes |
| Shortlist teams | Yes | Yes | Yes |
| Approve, reject or cancel teams | Yes | Yes | No |
| Manage participants | Yes | Yes | No |
| Export participant data | Yes | Yes | No |
| Manage email delivery | Yes | Yes | No |
| Manage contact messages | Yes | Yes | No |
| Manage event settings | Yes | No | No |
| Manage organizers | Yes | No | No |
| View audit logs | Yes | No | No |

Enforce permissions on every protected backend endpoint. Do not rely on frontend controls alone.

### Owl Post contact statuses

Keep existing database values: `received`, `replied`, `archived`. Display friendly labels: New message, Replied, Archived. Only mark a message as replied when an actual reply has been sent or recorded.

## 4. Automated communication

Automatically queue notifications for:

1. Successful registration — confirmation to team leader.
2. Shortlisting — shortlisting notification.
3. Final approval — approval notification and individual personalized PDF passes to every approved participant's registered email address.
4. Final rejection — respectful automatic rejection notification.
5. Cancellation — cancellation notification and pass invalidation.
6. Withdrawal — withdrawal confirmation and pass invalidation where applicable.

Require organizer confirmation before final approval, rejection or cancellation. Prevent duplicate email jobs and pass generation. Use a persistent PostgreSQL queue with retries and idempotency. Use mock email delivery during development and automated testing. Do not send real test emails without approval.

## 5. Migration 004

Creation of migration 004 is approved; hosted application is **not yet approved**.

Include necessary schema changes for registration statuses, status history, email jobs, participant passes, idempotency, active-team duplicate prevention, indexes, constraints, restricted runtime permissions and RLS policies. Additional numbered migrations may be created if technically preferable.

- Never modify applied migrations 001–003.
- Do not reset the database or delete existing data.
- Before applying new migrations to hosted Supabase, provide the SQL files, explain their impact and request explicit approval.

## 6. Team size

Keep the existing 3–5 participant limit, including the leader. Do not allow organizer-configured limits outside this range. Preserve the existing database constraint.

## 7. Remaining development instructions

Continue Phases 3–9 according to the original master prompt. Complete independent implementation and mocked testing even when external configuration is pending. Preserve existing frontend design, assets, animations and working functionality. Maintain `DEVELOPMENT_STATUS.md` and report actual tests and blockers. Automatically proceed to the next available phase when prerequisites are satisfied.

Only request user participation when genuinely necessary for restricted runtime database credentials, hosted migration approval, Supabase Auth configuration, initial organizer account creation, Resend configuration, sending-domain verification or live integration testing.

Ensure single-command startup (`npm run dev` from project root) and single local port 5000. Do not deploy the application.

## 8. Outstanding security and verification actions

- Rotate exposed database credentials because a private `.env` was included in the uploaded ZIP. Never print or commit credentials; exclude private environment files from future ZIPs.
- Complete restricted `hackwarts_app` runtime role setup and configure `DATABASE_URL` securely.
- Phase 2 live database verification remains pending; run the appropriate readiness, migration-status and authorized integration checks before declaring it verified.
- Live authentication and email delivery remain dependent on external configuration.

Begin the next available implementation phase immediately. These instructions do not authorize hosted migration execution, deployment, paid service activation or real test email delivery.
