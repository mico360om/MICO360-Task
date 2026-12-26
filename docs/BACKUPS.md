# Backups

MICO360 Tasks makes its own backup copies. This page says what they hold, where they are kept, how to
download one, how to send them to Google Drive, and — step by step — how to restore one.

Everything is on one page: **Admin → Backups** (administrators only). It has the status, the kept copies
(each with **Restore**, **Download**, **Check this copy** and **Delete**), the settings, Google Drive and the history of
restores. System Settings keeps a small Backups card that opens it.

**Restoring replaces all of today's data with the copy.** There are two ways: the **Restore** button
("One-click Restore" below — it makes a safety backup first and undoes itself if it fails), and the
restore tool on the server, which restores side by side into a new database.

## What a copy holds

- **The whole database**: every table — tasks, projects, meetings and minutes, inspections, chat, users,
  settings, the audit log. It is read as one moment, so the copy is consistent even while people work.
- **Every uploaded file**: attachments, pictures, project logos, chat and meeting files (the `UPLOAD_DIR`
  folder).
- **The hosting settings and keys, only in a copy locked with a backup key** (since version 1.58.0): the settings
  MICO360 Tasks reads from hPanel's environment variables or `server.env`. Admin → Backups says for each copy
  "Settings included" or "Settings not included". See "Getting the hosting settings back" below.
- A list of contents with checksums, so the restore can prove every table and every file came back exactly.

Not in a copy:

- the Android app file (the downloads folder) — it is in every release package;
- **the backup key itself** (`BACKUP_ENCRYPTION_KEY`): it opens the copies, so it is never inside one;
- **the server's settings, when the copy isn't locked** (`.env`, the hPanel environment variables, or the Windows
  server's `config\server.env`). Keep those somewhere safe as well: a restored database on a *new* server needs
  the same `SECRETS_ENCRYPTION_KEY` (or, without one, the same `JWT_ACCESS_SECRET`) to read the stored AI
  provider keys and the Google Drive connection. Other settings can be made again.

## When copies are made

- **Every night from 02:00, company time** (Oman time unless `COMPANY_TIMEZONE` says otherwise) — until an
  administrator chooses otherwise in **Admin → Backups → Settings**: automatic copies on or off; every
  hour, every 6 hours, every 12 hours, once a day, once a week on a chosen day, or once a month on a
  chosen day (1 to 28, so every month has it); and the start hour. "Every 6 hours"
  from 02:00 means 02:00, 08:00, 14:00 and 20:00. If the server was off at a start time, the copy is made
  as soon as it is running again (before the next start time; a weekly copy only on its own day; a monthly
  copy on any later day until the next month's).
- **Every hour** starts at minute 0 (the server looks every 10 minutes, so up to 10 minutes later). An hour
  that begins while another backup is still running, or being sent to Google Drive, is skipped: nothing waits in a queue.
- The nightly copy is on for both real servers — the Hostinger site and the Windows server run with
  `NODE_ENV=production` — and off on development, QA and test servers (their copies would land in the
  repository). `BACKUP_NIGHTLY=true` / `false` says otherwise.
- If an automatic copy fails, it is tried again an hour later, three tries for each start time. When the third
  fails (hourly: the next hour is the next try, so after three failed hours; monthly: three tries a day until one
  works; both tell again once a day while it lasts), every administrator gets a notification and an email (if email is set up) and the Backups page shows the reason — also when the
  server was stopped part-way through a copy (a restart, a deployment, too little memory). A copy that
  works is quiet — unless **Tell administrators when a backup is made** is switched on in the settings.
  A copy started with Back up now that fails is told to the administrators at once.
- If no new copy has been made for a day and a half (the server isn't running at night, say), System
  Settings says so and the administrators get **one** email about it; the next good copy resets it. With
  copies once a week or once a month this is not checked.
- A copy still running after 3 hours is stopped and counts as a failed try, so a stuck disk can't block
  the next ones.
- An administrator can make one at any time: **Admin → Backups → Back up now**. It takes a few
  minutes on a busy server; the page says when it is ready.
- On Hostinger the app can be paused when nobody uses it. The cron job in
  [DEPLOY-HOSTINGER.md](DEPLOY-HOSTINGER.md) (Step 6) keeps it running, so the nightly copy happens.

For scale: a test company with 129,000 rows and 150 MB of files made a **152 MB copy in about
8 seconds** and restored it in about 30 seconds on an ordinary PC.

## Every copy is checked

Right after a copy is made the server reads it back: every table and every file against its checksum. The
list shows **Checked ✔** with the date, or **Damaged ✖** with the reason; administrators are told when a
new copy does not pass. **Check this copy** does the same check again at any time (for example before a
restore, or after the disk had trouble). A damaged copy, or one locked with a different backup key, can't
be restored: its Restore button is off.

## What is kept

- **The last 7 nights**, plus **one copy a week for the 4 weeks before** (the last copy of each week,
  following the company week in System Settings) — so about five weeks back.
- **The 3 newest copies made with "Back up now"**, on top of those. Pressing it never pushes out a
  nightly copy — useful if you press it *after* noticing a mistake.
- **Hourly copies** (only while copies are made every hour): the newest 24 automatic copies, on top of the
  others. When another choice is made, they go with the next clean-up; the last copy of each day stays.
- **Monthly copies** (none unless a number is chosen): the last copy of each month, for that many months
  before the daily and weekly copies.
- The **newest copy that passed its check is never deleted** by the clean-up, even when newer copies are damaged.
- Older copies are deleted automatically: on the server **and** in Google Drive.
- **Delete** beside a copy removes that one from the server at once, for good (it asks first). Its Google
  Drive copy stays there until Drive's own older copies are cleared. The **only good copy left can't be
  deleted** — press Back up now first — nor can the only copy that passed its check while the others were never
  checked (check another one first), and nothing can be deleted while a backup or a restore is running or
  while that copy is being checked. A deleted nightly copy is not made again that night. Who deleted which
  copy is in the Audit Logs (module `backups`).
- These numbers are the starting values. **Admin → Backups → Settings** changes them: daily copies 1–60,
  weekly copies 0–52, monthly copies 0–24, hourly copies 1–48, copies made with Back up now 1–20. The form shows about how much disk space the
  chosen numbers need (from the size of the newest copy) beside the free space.
- A **safety backup** (made just before a restore) is kept for 7 days, outside these numbers, and is not
  sent to Google Drive.

Room needed: about 14 copies, each roughly the size of the uploaded files plus the compressed database.
Every copy holds everything (the data **and** the files). Admin → Backups shows how many copies
are kept on the server and how much room they take in all.

**Size warning.** Admin → Backups shows a warning — and the administrators get **one** email —
when either of these first happens:

- the copies kept on the server take more than **5 GB** in all (`BACKUP_WARN_GB` changes the limit); or
- the free disk space is less than about **twice the newest copy**, so the next copies may not fit.

The email is sent again only after the problem has cleared and come back. What to do: check the disk
use (on Hostinger: hPanel → the website's **Dashboard** → *Disk usage*), delete copies you no longer need
(**Admin → Backups → Delete**), keep fewer copies (**Settings** on the same page), or remove old uploaded
files that are no longer needed.

Before each copy the server also checks the free disk space (it needs about the uploads plus the database,
and a fifth more). **On shared hosting such as Hostinger, that check may see the whole disk of the
shared machine rather than your plan's own limit**, so it can pass while the plan is nearly full; the
copy then fails with "The server's disk is full." and the administrators are told. Look at the plan's
use now and then in hPanel: the website's **Dashboard** shows *Disk usage* (and *Inodes*, the number of
files) against the plan's limit; **Files → File Manager** shows what `mico360-data/backups` takes. If it
gets close, upgrade the plan or remove old uploads — not the newest backup copies.

## Where they are kept

In a private folder on the server, **never** one the website serves:

| Server | Folder |
| --- | --- |
| Hostinger (task.mico360.com) | `~/mico360-data/backups`, beside `~/mico360-data/uploads` |
| Windows server | `backups` in the data folder (default `%LOCALAPPDATA%\MICO360 Tasks Server\backups`) |

The folder is `BACKUP_DIR` when that setting is filled in; otherwise it is a `backups` folder beside the
uploads folder. The server refuses to put copies inside the uploads folder or the web app, and — on a
real server (`NODE_ENV=production`) — inside the app folder, which a new deployment replaces: each copy
then fails with that reason in System Settings (and the nightly failure email). Set `BACKUP_DIR`, or an
absolute `UPLOAD_DIR` outside the app, to fix it. On other servers System Settings only warns. Copies are named
`mico360-tasks-backup-<date>-<time>-<code>.tar.gz` (`.tar.gz.enc` when encrypted). Only files with
these names are ever deleted — the Windows tray's own `mico360-….sql` dumps are left alone.

## Downloading a copy

**Admin → Backups** (administrators only) lists the kept copies: date, size, nightly / weekly / Back up
now, how its check went, and whether it reached Google Drive. **Download** saves the file straight to your computer
(the link works once, for two minutes). Every download is recorded in the Audit Logs (module
`backups`). A copy holds everything, including password hashes — keep downloaded copies private.

An unencrypted copy is a normal `.tar.gz`: 7-Zip or Windows' `tar` can open it to look inside
(`manifest.json`, `database/<table>.jsonl`, `files/…`).

## Locking the copies (backup key)

A copy holds everything, password hashes included. **Lock the copies with a backup key**, so that a
downloaded copy or the Google Drive folder is of no use to anyone without the key. It is optional in the
app, but recommended — and on a real server (`NODE_ENV=production`) without a key, System Settings →
Backups says the copies aren't locked, and the administrators get one email when the first unlocked copy
is made.

With a key, every copy is encrypted (AES-256), on the server and in Google Drive, and its name ends in
`.tar.gz.enc`.

> **Keep the key in two safe places away from the server** — a password manager, and a sealed paper
> copy. **Not in Google Drive** (the copies are there: a key beside them unlocks them) and not in email.
> Without the key, **no locked copy can ever be restored** — nobody, including us, can open them. If the
> server is lost, the key on it is lost with it.

### Step by step

1. **Make a key**: 32 random bytes, written as 44 characters. On any computer with Node — the Hostinger
   SSH terminal, or the Windows server's own `"<program>\node\node.exe"` — run:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

   It prints something like `q8Zr…kLw=` (letters, digits, `+`, `/`, `=`). Each run gives a new one: make
   it once. (A password manager's generator works too: 40 or more random letters and digits.)
2. **Save it** in the password manager straight away, and write the sealed paper copy.
3. **Give it to the server** — copy it exactly, with no spaces around it:
   - **Hostinger**: hPanel → Websites → task.mico360.com → Advanced → Node.js → **Environment
     variables**: add `BACKUP_ENCRYPTION_KEY` with the key as its value, save, then **Restart**.
   - **Windows server**: tray icon → **Edit server settings**: add the line
     `BACKUP_ENCRYPTION_KEY=<the key>`, save, then tray icon → **Restart the server**.
4. **Check**: Admin → Backups now says "Copies are encrypted with the backup key", and the
   "aren't locked" warning is gone. Press **Back up now**: the new copy's name ends in `.tar.gz.enc`.

Copies made before the key was set stay unlocked until they are deleted by the 7 + 4 rule (about five
weeks); delete them by hand (server folder and Google Drive) if they should go sooner. If you change the
key, keep the old one until the old copies have gone: each copy needs the key that was set when it was
made.

To restore a locked copy, give the key with `--key-file <a file holding the key>` or as
`BACKUP_ENCRYPTION_KEY` in the settings file given with `--env-file`. **A key that once had spaces
around it** (copies made while it did were locked with the spaces): give it with `--key-file` (the file
holding the key exactly as it was set), or in quotes in the settings file —
`BACKUP_ENCRYPTION_KEY="  the key  "`. Without quotes the spaces are dropped and that copy won't open.

### Getting the hosting settings back

A restore — the Restore button or the tool — **never changes the server's own settings**, and the website never shows
them. When a server is lost, the restore tool writes the ones kept in a locked copy to a new file:

```bash
npm run backup:restore -- <copy file> --settings-into <new file> --key-file <file holding the key>
```

The file has one setting on each line. Copy them into hPanel's environment variables (or `server.env`), add
`BACKUP_ENCRYPTION_KEY` yourself, check that addresses such as `DATABASE_URL` still suit the new server, then **delete the
file**: it holds passwords and keys. The tool never writes over a file that is already there.

## Google Drive (one-time setup)

Each new copy can also go to the owner's own Google Drive, into a folder called **MICO360 Tasks
backups**. The app asks only for Google's `drive.file` permission: it can see and change **only the files
it puts there** — nothing else in the Drive. The same 7 + 4 (+ 3) rule, or the numbers chosen in the
settings, is applied there. The page shows how much of the Drive's space is used.

### 1. Make the Google sign-in for the app (once, in Google Cloud)

1. Go to <https://console.cloud.google.com>, signed in with the owner's Google account. Create a project,
   e.g. **MICO360 Tasks**.
2. **APIs & Services → Library**: search for **Google Drive API** and press **Enable**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding / Audience):
   - User type: **External**.
   - App name **MICO360 Tasks**, support email and developer email: the owner's.
   - Scopes (Data access): add **`.../auth/drive.file`** only.
   - **Audience → Publishing status: press "Publish app" so it says "In production".** While it says
     "Testing", Google stops the connection after 7 days and backups stop reaching Drive. With only the
     `drive.file` scope Google does not need to review the app.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**, name **MICO360 Tasks server**.
   - **Authorized redirect URIs**: `https://task.mico360.com/api/v1/backups/google/callback`
     (for the Windows server see below).
   - Press **Create** and copy the **Client ID** and **Client secret**.

### 2. Give them to the server

- **Hostinger**: hPanel → Websites → task.mico360.com → Node.js → **Environment variables**: add
  `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` with the two values, then **Restart**.
- **Windows server**: tray icon → **Edit server settings**, add the two lines, save, then **Restart the
  server**. Google only accepts `https://` addresses or `localhost` for this, so also add
  `http://localhost:<port>/api/v1/backups/google/callback` as a second redirect URI in step 1.4, put
  `GOOGLE_REDIRECT_URI=http://localhost:<port>/api/v1/backups/google/callback` in the settings, and do the
  connecting below **on the server computer itself**, at `http://localhost:<port>`.

The client secret is a secret: keep it out of emails and chats.

### 3. Connect

Admin → Backups → **Connect Google Drive** → choose the owner's Google account → **Allow**.
You come back to System Settings: "Google Drive is connected", "Connected as <the account>". The next copy
goes to Drive too, and each copy in the list shows ✓ Sent to Google Drive.

- The connection is stored encrypted on the server (with `SECRETS_ENCRYPTION_KEY`).
- **Disconnect** stops new copies going to Drive and takes the app's access back at Google; copies already
  in Drive stay there.
- If the owner removes the app's access in their Google account (or the Google client is deleted),
  System Settings says "Google Drive no longer accepts this connection" and the administrators get an
  email after the next nightly copy. Press **Connect again**.
- If someone deletes the folder in Drive, the next copy makes it again.

## One-click Restore (Admin → Backups)

Each kept copy has a **Restore** button. It puts the whole site back to how it was when the copy was
made: everything added or changed after that is lost (tasks, comments, files, meetings, people).

What happens, in order:

1. The dialog shows the copy's date and what is lost. You type **RESTORE** (capital letters) and your own
   password. The server checks both; a wrong word or password changes nothing.
2. **Checking the copy** — the whole copy is read against its checksums, and the free disk space is
   checked. A damaged copy, a copy locked with another backup key, a copy made by a newer version, too
   little disk space, or a backup being made at that moment: the restore stops here and nothing is changed.
3. **Making a safety backup** — a full copy of today's data is made and checked. If it can't be made the
   restore stops; nothing is changed.
4. **The site pauses.** Every page shows "The site is being restored. Please wait a few minutes." and the
   background jobs (emails, reminders, the automatic backup) wait.
5. Today's file folders are **moved aside** (not deleted) and the copy's data and files are put in place.
6. Everything is read back and compared with the copy.
7. The site opens again and **everyone signs in again**. Administrators get a notification and an email
   when a restore starts and when it finishes or fails. The restore is in **Restore history** and in the
   audit log.

If step 5 or 6 fails, the server **undoes the restore by itself**: the moved folders are put back and the
safety backup is loaded, so the site has the data from just before the restore. History then says
"Failed and undone" with the reason.

Afterwards:

- The files from before the restore stay on the server for 7 days, in a folder called `.restored-aside`
  beside the uploads folder, then they are removed.
- The safety backup stays in the list of copies for 7 days. To go back to the data from before the
  restore, restore the safety backup.
- The list of copies is kept as it was (a restore never removes a copy from the folder).
- Only one backup or restore runs at a time.

### Restoring only part of a copy

At the top of the Restore window, **What to restore** has three choices. *Everything* (described above) is
chosen unless you change it. All three ask for the word RESTORE and your password.

**Only the database.** The same steps as Everything — safety backup, pause, automatic undo, everyone signs in
again — but no file folder is moved or changed. Files added or deleted since the copy may no longer match:
a file added after the copy stays on the disk with nothing pointing to it, and a task can list a file that
was deleted since (put it back with *Only chosen files*).

**Only chosen files.** The window lists the files inside the copy: search by name, or show only the files
that are missing now. Each one shows its original name (where the copy knows it), its size, and whether it is
missing, different or the same now. The first time, the server reads the whole copy to make the list, so a
large copy takes a few minutes. Choose up to 500 files at a time. Then:

1. The whole copy is checked, and the chosen files are written under temporary names outside the uploads
   folder and checked against the copy. Nothing on the site has changed yet.
2. A missing file is put back. A different file is first set aside (kept 7 days in `.restored-aside`), then
   replaced in one step. A file that is the same is left alone.
3. Each restored file is read back. If anything fails, all the files changed so far are put back as they were
   ("Failed and undone").

The site stays open, the database is not changed, no safety backup is made and nobody is signed out. A task
or message that was deleted does not come back with its file. If a file could not be put back as it was,
History says "Failed" and names it; the earlier version is in `.restored-aside/<restore id>/` for 7 days.

### Before going back to an older version (or updating the site)

- Don’t update the site or go back to an older version while a restore is running: wait until the Restore history shows how it ended.
- Versions before 1.55.0 don’t know the hourly and monthly copies: they read those schedules as daily and, at their next backup, remove the copies beyond their own numbers. Before going back, download the copies you need, or turn automatic backups off.

A restore keeps today’s backup settings (how often, and how many copies are kept), not the ones inside the copy. Only on a new server, where nothing was saved on Admin → Backups yet, the copy’s own settings are used.

### If the server stops during a restore

The restore writes each step into a small file in the backup folder (`restore-state.json`). When the
server starts and finds a restore that did not finish, it puts the safety backup back **before** it serves
anything, then opens the site. Nothing needs to be done by hand. After *Only the database* it touches no
file; after *Only chosen files* it only puts the changed files back.

### If a restore gets stuck

"Stuck" means the restore failed **and** the safety backup could not be put back (for example the disk
is full). The site stays paused on purpose, so half-loaded data is never shown. The Backups page and the
email name the safety backup's file.

1. Fix the cause (usually: free disk space).
2. Restart the app from the hosting panel. At start it tries again to put the safety backup back; when
   that works the site opens.
3. If it still can't: restore the safety backup by hand with the restore tool below
   (`npm run backup:restore -- <the safety backup file> --into <the live database> --force`, with the app
   stopped), move the folders in `.restored-aside/<restore id>/` back to their places, then create an
   empty file called `restore-resolved` in the backup folder and start the app. The file tells the
   server the restore was fixed by hand; it closes the stuck restore and opens the site.

## Restoring a copy with the restore tool

The restore tool puts a copy into a database **that you name**, and its files into a folder that you
name. The safe way, described here, is **side by side**: restore into a *new* database and a *new* files
folder, then point the app at them and restart. The live data is not touched until you switch, so you can
switch back.

What the tool does: it checks the whole copy against its checksums first (a damaged or incomplete copy is
refused before anything changes), refuses a database that already holds tables (unless `--force`, which
wipes it) and a files folder that already holds files (unless `--force-files` — asked for separately),
refuses a copy made by a newer version of the app (update the app first), creates the tables
exactly as they were when the copy was made, loads every table, writes every file, then reads everything
back and compares it with the copy. It ends with "✔ Restored … Every table and file was read back and
matches the copy."

To check a copy without restoring it (no database needed):
`npm run backup:restore -- <copy file> --check` (add `--key-file <file>` for an encrypted copy).

### On Hostinger (task.mico360.com)

1. **Make an empty database**: hPanel → Databases → **MySQL Databases** → create one (for example
   `u116607139_restored`) and add the app's existing database user to it with **All privileges**. (The
   tool can't create databases on Hostinger.)
2. **Have the copy on the server**: the copies are already in `~/mico360-data/backups`. For a downloaded
   copy, upload it there with hPanel → File Manager.
3. **Open SSH** (hPanel → Advanced → SSH Access) with the Node.js environment active, as for `deploy.sh`,
   and go to the app's folder (the one with `server.mjs`).
4. **Give the tool the database address**: the hPanel environment variables are not visible in SSH, so
   make a private settings file, then put the `DATABASE_URL` value from hPanel into it (and
   `BACKUP_ENCRYPTION_KEY`, if copies are encrypted):

   ```bash
   install -m 600 /dev/null ~/restore.env
   nano ~/restore.env        # DATABASE_URL=mysql://…   (one setting per line)
   ```

5. **Check the copy**, then **restore it**:

   ```bash
   npm run backup:restore -- ~/mico360-data/backups/<copy file> --check --env-file ~/restore.env
   npm run backup:restore -- ~/mico360-data/backups/<copy file> --into u116607139_restored --files-into ~/mico360-data/uploads-restored --env-file ~/restore.env
   ```

6. **Switch**: hPanel → Node.js → Environment variables: change `DATABASE_URL` to end in
   `/u116607139_restored`, and `UPLOAD_DIR` to `/home/<your hPanel user>/mico360-data/uploads-restored`.
   Press **Restart**. If the restored copy came from an older version of the app, the start-up brings it up
   to date by itself.
7. **Check** the site: sign in, open a few projects and tasks with attachments.
8. Delete `~/restore.env` (`rm ~/restore.env`). Keep the old database and the old uploads folder until you
   are sure; then delete them in hPanel / File Manager.

### On the Windows server

The server must be running (its database is used). Below, `<program>` is the program folder (default
`%LOCALAPPDATA%\Programs\MICO360 Tasks Server`), `<data>` the data folder (default
`%LOCALAPPDATA%\MICO360 Tasks Server`) and `<port>` the database port `MICO360_MYSQL_PORT` in
`<data>\config\server.env`. Open **Command Prompt**:

1. **Make an empty database** with the bundled MySQL:

   ```bat
   "<program>\mysql\bin\mysql.exe" --defaults-extra-file="<data>\config\mysql-admin.cnf" --host=127.0.0.1 --port=<port> -e "CREATE DATABASE mico360_restored CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT ALL PRIVILEGES ON mico360_restored.* TO 'mico360'@'localhost'; GRANT ALL PRIVILEGES ON mico360_restored.* TO 'mico360'@'127.0.0.1';"
   ```

2. **Restore** (the copies are in `<data>\backups`; a downloaded copy can be anywhere):

   ```bat
   "<program>\node\node.exe" "<program>\app\backend\dist\src\scripts\backup-restore.js" "<data>\backups\<copy file>" --into mico360_restored --files-into "<data>\uploads-restored" --env-file "<data>\config\server.env"
   ```

3. **Switch**: tray icon → **Edit server settings**: change the end of `DATABASE_URL` from `/mico360` to
   `/mico360_restored`, and set `UPLOAD_DIR=<data>\uploads-restored`. Save, then tray icon → **Restart the
   server**.
4. Check the app; keep the old database and `uploads` folder until you are sure.

### Replacing the live database in place (only with help)

`--into <the live database> --force` wipes that database and restores the copy into it. Stop the app first.
The tool refuses the live database without `--force`, and with it waits 10 seconds (press Ctrl+C to
stop). Writing the files into the live uploads folder needs `--force-files` as well. Prefer the
side-by-side way above.

If a restore stops part-way (the disk fills, the connection drops), the tool says so: the database you
restored into — and the files folder, when files were written — then hold only part of the copy. Don't
use them: empty them (or make a new, empty database and folder) and run the restore again.

### Messages you may see

| Message | What to do |
| --- | --- |
| The database "…" is not empty | Make a new, empty database (step 1), or add `--force` to wipe that one. |
| The folder … is not empty | Give a new, empty folder to `--files-into`, or add `--force-files` to write into that one. |
| … now holds only part of the copy | The restore stopped part-way (the reason comes first). Empty that database (and folder), or use new ones, and restore again. |
| The database "…" doesn't exist, and it couldn't be made here | Create it first (step 1). |
| This copy was made by a newer version of MICO360 Tasks | Update the app first, then restore. |
| This copy is locked with a backup key | Add `--key-file <file with the key>`, or `BACKUP_ENCRYPTION_KEY` in the settings file. |
| That backup key does not open this copy | Use the key that was set when the copy was made. If it once had spaces around it, give it with `--key-file`, or in quotes (see "Locking the copies"). |
| The backup file is incomplete / damaged | Use another copy (the day before, or the Google Drive one). |

## Settings

| Setting | Meaning |
| --- | --- |
| `BACKUP_DIR` | Where copies are kept. Blank = `backups` beside `UPLOAD_DIR`. Must be private, outside the app. |
| `BACKUP_ENCRYPTION_KEY` | The backup key that locks every copy (16+ characters; recommended: the 44-character key from "Locking the copies"). Blank = unlocked copies, warned about on a real server. |
| `BACKUP_NIGHTLY` | Blank = on when `NODE_ENV=production` (the Hostinger site, the Windows server), off on other servers. `true` / `false` says otherwise. Back up now works either way. |
| `BACKUP_WARN_GB` | The size warning: the copies kept on the server taking more than this many GB in all. Blank = 5. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | The Google sign-in made in "Google Drive (one-time setup)". Blank = no Google Drive. |
| `GOOGLE_REDIRECT_URI` | Only when it differs from `API_BASE_URL` + `/api/v1/backups/google/callback` (the Windows server). |

`npm run backup:create` makes a copy from the command line, the same as Back up now (on the Windows
server: `"<program>\node\node.exe" "<program>\app\backend\dist\src\scripts\backup-create.js" --env-file
"<data>\config\server.env"`).
