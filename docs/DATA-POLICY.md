# Backup, Data-Retention & PII Policy (T19.6)

## Personal data (PII) we store

- **Users**: name, email, username, hashed password (bcrypt), timezone/locale/theme preferences,
  lockout state. No plaintext passwords are ever stored.
- **Activity & audit logs**: which user did what, when.
- **Comments / attachments**: user-generated content that may contain personal data.

Passwords are hashed with bcrypt; OTP and password-reset tokens are stored **hashed** (bcrypt and
SHA-256 respectively) and are single-use and time-limited. JWT refresh tokens are stored hashed.

## Backups

The app makes its own backups ([BACKUPS.md](BACKUPS.md)):

- **What**: every night from 02:00 company time, one file holding the whole database (every table, read
  as one consistent moment) and every uploaded file (`UPLOAD_DIR`), with checksums.
- **Kept**: the last 7 nights, one copy a week for the 4 weeks before (about five weeks), and the 3
  newest "Back up now" copies. Older copies are deleted automatically, on the server and in Google Drive.
- **Where**: a private folder on the server (`BACKUP_DIR`, never served by the website), and — when an
  administrator connects it — the owner's Google Drive, with the `drive.file` permission only (the app
  sees only the files it makes there).
- **Access**: only administrators can see, make or download copies; every download is in the audit log.
  A copy holds everything, including password hashes, so downloaded copies must be kept private.
- **Encryption**: with `BACKUP_ENCRYPTION_KEY` (AES-256) — optional in the app, but the owner wants the
  copies locked, and a production server without a key says so in System Settings (and emails the
  administrators once). The key is kept in a password manager, never beside the copies in Google Drive.
  The Google Drive connection and AI provider keys inside a copy stay sealed with
  `SECRETS_ENCRYPTION_KEY` either way.
- **Restore tests**: the restore tool checks every table and file against the copy after restoring; the
  automated tests restore a copy into an empty database on every build. Try a restore into a spare
  database now and then (BACKUPS.md, "Restoring a copy").

## Retention

- **Soft-deleted** tasks/projects/comments keep a `deletedAt` marker; purge rows older than
  **90 days** with a scheduled job if hard deletion is required.
- **Login OTPs / password-reset tokens**: expire quickly (minutes–1 hour) and can be pruned daily.
- **Audit logs**: retain **1 year**, then delete.
- **Email log**: retain **90 days** for deliverability debugging. A failed email's rendered copy (never one with a
  secret link or code) is kept with its row so it can be tried again or sent again; it is cleared once sent and
  goes with the row after 90 days.
- **Notifications**: a read notification is kept **90 days**; one never read, **180 days**.
- **Birthday history**: who was told about a birthday, by name, is kept **12 months**; after that only the
  number of people told stays.
- **SMS records** (`sms_messages`) are kept (the owner keeps them); task, meeting and chat data are not removed
  by age.

**How it is enforced** (since 12 Dec 2026): a clean-up job in the server’s job scheduler runs once a day (and
at start-up), on one server at a time (`data-policy-retention` lease). It deletes audit log entries older than
1 year, email log entries older than 90 days (except an email still waiting to be tried again), read notifications older than 90 days and unread ones older than
180 days, and birthday recipients older than 12 months, in batches of at most 5,000 rows (`src/modules/data-policy/retention.ts`). System Settings shows the
periods, read-only, under **Data keeping**.

## Subject requests (export / erasure)

- **Export**: anyone can download their own data from **Profile → Download my data**
  (`GET /api/v1/users/me/export`). The JSON file holds their profile, project memberships, tasks
  assigned to or created by them, comments, uploaded-file details, chat messages, meeting notes,
  action items, recent activity, account events, their starred projects and tasks, their MICO AI chats and their
  birthday greetings (with whose birthdays they were told about). Deleted items are left
  out, each section is capped at the latest 5,000 entries, and every export is recorded in the
  audit log.
- **Erasure**: on a verified erasure request, an administrator deactivates the account (and saves), then
  uses **Remove personal data…** in Edit user (`POST /api/v1/users/:id/personal-data/remove`,
  `src/modules/data-policy/personal-data-removal.ts`). It is irreversible, and the administrator must type the
  person’s current email to confirm. It:
  - renames the person **“Former user NNNN”** and replaces their email, username, password, photo (the file is
    deleted), job title, SMS number, phone and organisation with placeholders;
  - deletes their sign-ins (refresh tokens, ended sessions), emailed codes and sign-in challenges, trusted
    browsers, phone push tokens, web push subscriptions, calendar link, bookmarks, stars, room PIN, Microsoft Teams
    connection, MICO AI chats and their own notifications;
  - rewrites copies of their details the app made elsewhere to the placeholders: the audit log, task activity,
    other people’s notifications, the email log, minutes “Sent” logs, meeting reminder sends, training
    certificates and SMS records (the number is removed; the record stays);
  - keeps their tasks, comments, files and meeting records, shown under the new name, so the history stays
    intact (files they uploaded to tasks are project records and are not deleted);
  - is recorded in the audit log (`user.personal-data.remove`) with the new name only, never the old details.
  Text people typed themselves (a comment or description that names the person) is not rewritten.

## MICO AI

- Each person's MICO AI chats (`mico_ai_chats`, `mico_ai_messages`) are private to them: no one
  else can open them, administrators included. A chat deleted by its owner is deleted for good,
  with all its messages.
- A chat keeps copies of the data shown in its answers (the tables, and the records they came
  from, so later questions can use them) until the chat is deleted. Before an answer uses such a
  copy again, each record is checked against what the person can see at that moment, and records
  they have lost access to are left out.
- When an administrator deletes a user, that user's MICO AI chats are deleted too.
- MICO AI reads only what the person can already see (their projects' tasks, the meetings they
  may open, the chat conversations they are part of) and changes nothing.
- The audit log records only that MICO AI was used (`mico-ai.ask`), never the question or the
  answer. The question and the data it needs are sent to the AI service set up in AI Management.
- When someone asks about a file attached to a task they can see, the text read from it is sent to that
  AI service as well.
- **Ratings** ("Was this helpful?", `ai_feedback`) are kept for one year. Administrators see them without
  names, and the question and answer only when the person ticked "Share". They are deleted with the
  person's data.
- **AI usage counts** (`ai_feature_days`) hold only the day, feature, model, number of requests, failures
  and times, for 90 days: no names and no text.
- **The quality check** asks fixed questions about a made-up company. It reads and sends no company data.

The public privacy notice for staff (`/privacy` in the web app, linked from sign-in and the phone
app) summarises this policy in plain language. `/terms` holds the terms of use.

## Authorization model

MICO360 Tasks is a single-organization tool with **per-project visibility**:

- **Authentication**: every `/api/v1` route except `/auth/*`, `/health` and `/config` requires a
  valid access token. Suspended or signed-out sessions are refused right away (token version check).
- **Project access**: an administrator sees every project. Anyone else sees a project, and every
  task, column, comment, file and chat channel in it, only when they own, manage, created or belong
  to it. Assignees must be project members. Removing someone from a project removes their access to
  its tasks and its chat.
- **Role gates (RBAC)**: admin-only areas (user management, reports, audit logs, system/AI settings,
  project create/update/archive/delete) require the `ADMIN` role; employees get `403`.
- **Per-project manager tier**: column management and task deletion accept an admin **or** the
  project's `MANAGER` (`ProjectMemberRole`).
- **Ownership**: a user acts only as themselves, for example their own notification preferences,
  sessions, meeting notes (the organizer may also moderate them) and data export.

Meeting notes are soft-deleted (restorable with **Undo**), like tasks, projects and comments.

## Access & security

- Authorization is enforced **server-side** (RBAC + the manager tier above); employees cannot reach
  admin routes.
- Refresh tokens are **revocable and rotated**: each `/auth/refresh` rotates (single-use) the token
  and rejects a revoked/reused one; `/auth/logout` revokes server-side.
- Rotate `JWT_*` secrets and the **Mailjet secret** (shared in plaintext during planning) before
  go-live, and on any suspected exposure.
- Restrict database and backup access to the minimum set of operators.

## Sign in as (administrators)

An administrator can open someone's account to see and do exactly what they see (User & Profile
Management → **Sign in as**, on the person's row or in the Manage account window).

- **Who**: administrators only, from their own website session (which already passed two-step sign-in).
  Any active, verified, unlocked account except their own, other administrators included. At most 10
  starts per administrator per hour. Not from the Android app or the extension.
- **How long**: a separate session that ends after 1 hour (`IMPERSONATION_SECONDS`, default 3600);
  renewing it never goes past the hour. **Back to my account**, Sign out or the hour ending returns to
  the administrator's own session. It also ends at once if the administrator or the person is
  deactivated, suspended or signed out everywhere.
- **Recorded**: the start (`user.impersonate.start`) and the end (`user.impersonate.end`) are in the
  Audit log. Every change made meanwhile is saved as the person's, with the administrator in
  `actedById`; the Audit log shows "Admin X as User Y", and task and meeting history show
  "(by Admin X)" to administrators only. The person is not told.
- **Not allowed meanwhile** (403 "Not allowed while signed in as someone else."): changing the person's
  password, email, two-step sign-in, trusted browsers, devices, push notices, calendar link or room
  PIN; Sign in as again; Remove personal data. No offline copy is made in the installed app (the
  administrator's own copy is left as it is). The session is not listed under Your devices.
