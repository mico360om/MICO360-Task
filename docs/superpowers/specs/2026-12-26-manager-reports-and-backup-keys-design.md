# Managers and management reports + hosting settings in backups

Date: 26 December 2026. Status: approved by the owner on 26 December 2026 ("Approve both, build them").

## Part 1: Company Managers build and send management reports

**Decided by the owner**
- Company Managers may build and send management reports.
- An administrator approves each report before it can be sent (the rule stays as it is).

**How it works today**
- Only administrators build, edit, approve and send.
- A Manager can read an approved report, and only if the company's sending list includes them.

**What a Manager can do after this change (their own active companies only)**
1. See Management reports in the menu, with the reporting status of their company.
2. Build the report for a month, and read its drafts and earlier versions.
3. Edit the summary, the management note and the decisions while it is a draft, and have the summary written again by AI (this counts towards the Manager's own AI limit).
4. Press "Ask for approval": administrators get one notice for that version.
5. Get a notice when it is approved, check who will receive it, and send it.

**What stays with administrators**
- Approving.
- The "All companies" report.
- Templates, due days, automatic building and sending, and the sending list (who receives it, and outside email addresses).

**Worth knowing**
- A Manager will see the names and email addresses on their company's sending list before they send, and who received earlier sendings. Today only administrators see these.
- Every build, edit and sending is recorded in the Audit log with the Manager's name.

**Ways considered**
- Open the existing pages to Managers for their own companies (chosen: one set of screens and rules, checked on the server).
- A separate page for Managers: twice the screens to keep in step, no gain.
- A permission switch for each Manager: more to manage, and not asked for.

## Part 2: Hosting settings and keys in backup copies

**Decided by the owner**
- Backup copies include the hosting settings and keys.

**How it works today**
- Copies hold the database and the uploaded files. They do not hold the hosting settings (database address, sign-in secrets, email keys and so on).
- Copies are locked only when BACKUP_ENCRYPTION_KEY is set in Hostinger.

**Proposed**
1. The settings go only into LOCKED copies. Without the lock key, copies are made exactly as today and the Backups page says the settings were left out, and why.
2. The lock key itself is never put in a copy. The owner keeps it somewhere safe outside Hostinger. If it is lost, locked copies cannot be opened.
3. Only the settings MICO360 Tasks uses are saved, not everything on the server.
4. Restoring on the website never changes the live hosting settings.
5. To get the settings back after losing the server, the restore tool writes them to a file, using the lock key. The website never shows their values.
6. Each copy on the Backups page says "Settings included" or "Settings not included". Copies already made do not change.

**Worth knowing**
- Whoever has both a copy and the lock key has everything, including the keys. Never keep the two together, for example both in Google Drive.

**Ways considered**
- Inside locked copies only (chosen).
- In every copy: an unlocked copy would hold the data and the keys to it. Unsafe.
- A separate settings file: one more thing to keep and lose.

## Both parts
- Existing reports, copies and settings are not changed.
- English and Arabic, phone to wide screens, tested on both databases before release.
- Published only after the owner says so.
