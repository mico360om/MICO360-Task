# Site alerts — an SMS and email when the site is down or errors pile up

Administrators get a text message and an email when:

1. **Errors pile up in the Error log** — checked by the app itself every 5 minutes (one server at a time).
   In the last 15 minutes, by default:
   - 10 or more **server errors**, or
   - 25 or more **errors of any kind** (people's own network errors, blocked files and update restarts don't count), or
   - a **new server error** (first seen within the hour) that happened 5 or more times.

   At most one alert an hour for each of the three; several at once make one alert. Only open rows count
   (an administrator's "Mark as fixed" is respected). The limits and an on/off switch are in
   **System Settings → Logs → Site alerts**.
2. **The site stops answering** — the app can't report itself when it is down, so a small script,
   `Web Portal/backend/scripts/site-watchdog.mjs`, run by the host's cron job every 5 minutes, asks
   `https://<site>/api/v1/health`. After **2 failed checks in a row** (5 minutes apart) it sends
   "not answering"; while it stays down, a reminder at most every 30 minutes (4 messages at most per outage);
   when it answers again, one "answering again" message.

**Who gets them:** every active administrator by email (when email is set up), and by SMS each administrator with
a mobile number whose own SMS and **System alerts** switches are on, when SMS is on and **System alerts** is on in
System Settings → SMS → What sends an SMS — the same rules as the other system alerts. Error alerts by SMS wait
for the person's quiet hours like every system alert (at most 5 a day each); the site check's own messages don't
(it can't read quiet hours while the app is down, and a site that is down is urgent).

**What it can't see:** the site check runs on the same host as the site. It notices the app stopping, crashing or
its database going down — **not the whole host being down** (then nothing on it can send anything). For that, add an
outside uptime monitor (for example a free plan of an uptime-check service) that watches
`https://task.mico360.com/api/v1/health`.

The **Site alerts** card shows the last site check ("Last site check: 15 Dec, 14:05 — the site answered."), and
says **"The site check isn't running — add the cron job."** when no check came in 15 minutes. **Send test alert**
sends a test SMS and email to the administrator who presses it.

## Setting up the site check on Hostinger (once)

The script needs nothing but Node.js and the app's installed packages (it uses the `mariadb` database driver).
Cron jobs don't get the website's hPanel environment variables, so it reads its settings from a small file.

### 1. Make the settings file

hPanel → Advanced → **SSH Access**, sign in, and create `~/mico360-watchdog.env` with the **same values as the
website's** environment variables (hPanel → Websites → task.mico360.com → Node.js → Environment variables, or
`Installer/1-Hostinger-Web-Server/environment.txt`):

```bash
cat > ~/mico360-watchdog.env <<'EOF'
APP_URL=https://task.mico360.com
DATABASE_URL=<the same DATABASE_URL as the website>
JWT_ACCESS_SECRET=<the same JWT_ACCESS_SECRET as the website>
SECRETS_ENCRYPTION_KEY=<the same value, if the website has one; else leave this line out>
MAILJET_API_KEY=<the same, when email is set up>
MAILJET_SECRET_KEY=<the same, when email is set up>
MAIL_FROM=<the same MAIL_FROM>
COMPANY_TIMEZONE=Asia/Muscat
EOF
chmod 600 ~/mico360-watchdog.env
```

`JWT_ACCESS_SECRET` / `SECRETS_ENCRYPTION_KEY` open the SMS gateway's saved password — they must be the website's.
If either changes on the website, change it here too.

### 2. Find Node.js and the app folder

Still in SSH:

```bash
ls -d /opt/alt/alt-nodejs*/root/usr/bin/node      # Node.js programs; use the 22 one
ls -d ~/domains/task.mico360.com/nodejs/"Web Portal"/backend/scripts/site-watchdog.mjs
```

Try it once — it prints one line, and with `--test` sends a test SMS and email to every administrator it would alert:

```bash
/opt/alt/alt-nodejs22/root/usr/bin/node ~/domains/task.mico360.com/nodejs/"Web Portal"/backend/scripts/site-watchdog.mjs --env-file=$HOME/mico360-watchdog.env
/opt/alt/alt-nodejs22/root/usr/bin/node ~/domains/task.mico360.com/nodejs/"Web Portal"/backend/scripts/site-watchdog.mjs --env-file=$HOME/mico360-watchdog.env --test
```

Expect `site-watchdog: site ok`. If a path differs, use the one the `ls` commands showed.

### 3. Add the cron job

hPanel → Advanced → **Cron Jobs** → Custom, **every 5 minutes** (`*/5 * * * *`), command:

```bash
/opt/alt/alt-nodejs22/root/usr/bin/node "$HOME/domains/task.mico360.com/nodejs/Web Portal/backend/scripts/site-watchdog.mjs" --env-file=$HOME/mico360-watchdog.env >> $HOME/mico360-watchdog.log 2>&1
```

Keep the existing keep-awake cron job (`curl … /api/v1/health`, [DEPLOY-HOSTINGER.md](DEPLOY-HOSTINGER.md) Step 6)
as it is. Within 5 minutes System Settings → Site alerts shows "Last site check: … — the site answered."
`~/mico360-watchdog.log` gets one line per run (clear it now and then).

### Notes

- **State:** the script keeps its state in `~/.mico360-site-watchdog.json` (`WATCHDOG_STATE_FILE` to move it):
  the failures in a row, when the outage began, when it last alerted, and a copy of who to tell and the gateway
  details (the password stays sealed), so it can still alert while the database is down. It writes its last check
  to the database table `site_watch` (one row) for the card.
- **SMS log:** each SMS it sends is in System Settings → SMS log (kind System, "system:site"); the app follows its
  delivery as usual once it is running.
- **Another address:** `WATCHDOG_SITE_URL=https://…` in the settings file checks that address instead of `APP_URL`.
- **Windows office server:** the same command in Task Scheduler every 5 minutes, with the backend folder's
  `.env` (the script reads `Web Portal/backend/.env` when no `--env-file` is given).
- **Testing locally:** `EMAIL_OUTBOX_DIR` (not in production) writes the emails to files; point the SMS gateway at a
  fake server. Never test against the live site's gateway.
