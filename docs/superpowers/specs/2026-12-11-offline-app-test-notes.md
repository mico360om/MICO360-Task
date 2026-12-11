# Offline installed app: phone checks (Task 18)

Version under test: `feat/offline-app` at c492c2db (site 1.35.0 + offline work). Run on 11 Dec 2026 by Claude (tester, Task 18).
Screenshots: `C:/mico-dev/t18-shots/` (numbers below in brackets, e.g. [16]).

## Setup used

- Code: a fresh worktree `C:/mico-dev/wt-t18` (detached at c492c2db), `npm ci`, `prisma generate`, production web build
  (`VITE_API_URL=/api/v1 vite build` + `scripts/write-precache.mjs`: 242 files, 5.11 MB, build 0bd16318e77c36be).
- Server: the backend from source (tsx, `NODE_ENV=development`), serving the built site through `WEB_ROOT`, on port 4520.
  Database `offline_t18` on MySQL 127.0.0.1:3316 (migrate deploy + `prisma/seed.ts`). `ADMIN_TWO_STEP=off`.
  Test data made through the API: task MICO-12 "Contoso pump check" (Omar, 2 checklist items, a comment by Sara),
  MICO-13 "Fabrikam valve" and MICO-14 "Northwind gauge" (Omar + Sara), meeting "Fabrikam site weekly" (started, Sara invited, 2 notes).
- Phone: AVD `mico360_tasks_test` (Pixel 6, Android 14, Google APIs x86_64), Chrome **113.0.5672.136** (the image's own Chrome, not updated).
  `adb reverse tcp:4520 tcp:4520`, site opened at `http://localhost:4520`. Driven by taps (uiautomator) and Chrome DevTools (`adb forward tcp:9335`).
- **How "offline" was made:** airplane mode alone does not cut the site, because `adb reverse` runs over the adb link, not the network.
  So offline = `cmd connectivity airplane-mode enable` + `adb reverse --remove tcp:4520` + a server restart (to close the
  connections already open). The phone then had no network (`navigator.onLine` false) and could not reach the server.
  Online = airplane mode off + `adb reverse` again.
- Signed in as **omar** (employee), later **sara**. The admin settings (1-day limit, offline off) were changed with SQL in
  `system_settings` (`offline.maxDays`, `offline.enabled`), as in the Task 17 e2e, and set back afterwards.
- Clock: `adb root`, auto time off, `date` moved +2 days and back, auto time on again.

## Android results

| # | Step | Expected | Actual | Result |
|---|------|----------|--------|--------|
| 1 | Chrome menu > "Install app" > Install | Install offered; app opens standalone | Menu had "Install app"; dialog named "MICO360 Tasks" [02]. The image has no Play services, so Chrome added a home-screen shortcut (not a WebAPK) [03]. It opens in Chrome's web-app window, no address bar, `display-mode: standalone` true. Home-screen label is **"MICO360"** (manifest `short_name`) [04]; `feat/pwa-identity` changes it to "MICO360 Tasks". Icon: red square with a white tick (old icon) | PASS (label: see note) |
| 2 | Sign in; wait on the Dashboard | No "Keep me signed in"; chip settles; Sync panel "Last synced {time}" + "Everything is sent." | No "Keep me signed in" box. First sync ran by itself; chip "Last synced 22:21" (the chip says "Last synced", not "Synced") [07]; panel "Last synced 22:24 … Everything is sent." | PASS |
| 3 | Offline; close and reopen; open My Tasks, a task, a meeting, the board, the calendar | Chip "Offline · last synced {time}"; all open from the saved copy | Chip "Offline · last synced 22:26" [10]. Task panel OK, with assignee (Omar Ahmed) and a Status choice [16]; board OK with "Offline — showing every synced task" [17]; calendar OK [18]; meeting OK with notes, Sara under People and an attendance choice [19]. **My Tasks: "Couldn't load your tasks. Retry"** on every offline open, for Omar and for Sara, also after opening My Tasks online first [11][15][34]. Dashboard: "Couldn't load your priorities" / "your tasks" / "due tasks" / "recent activity" [12][39]. The meeting failed on a second visit in the same offline session: "Couldn't load this meeting" [24]. See bug 1 | **FAIL** |
| 4 | Offline: tick a checklist item | Tick stays; counted | "Check seals" ticked, marked "Waiting to send" [20] | PASS |
| 5 | Offline: add a comment | Comment shows; count up | Shown as Omar's, "just now", "Waiting to send" | PASS |
| 6 | Offline: meeting note (+ attendance) | Shows; count up | Meeting opened online, then offline in the same session: new note shown "Waiting to send"; Sara set to Present, "Waiting to send" [28]. (Opened from a fresh offline start, the meeting may not open: step 3.) | PASS |
| 7 | Offline: add a photo | Kept on the device; count up | A picture made on the page and a picture picked with the real Android file chooser (Images / Photos / Recent) [22][23] both listed "Waiting to upload". Camera permission was declined, so the camera itself was not used. The over-limit file case was not tried | PASS |
| 8 | Offline: online-only things | "Needs internet"; pages show the card | /reports and /admin/settings: "This page needs internet. You’re offline — it opens when you’re back online." [25]. Task panel: Export and Watch greyed with title "Needs internet", Repeat and Delete task show "Needs internet" [26]; the task's comment Bookmark, Final MOM, Add attendee also marked. Tapping the greyed Export shows nothing (no notice) | PASS |
| 9 | Force-stop, airplane on, reopen | Signed in, same "{n} waiting to send" | "Offline · last synced 22:33. 2 waiting to send" kept after a force-stop; the top bar showed a clock with "2" [30] | PASS |
| 10 | Airplane off | Sends; "Sent recently"; nothing waiting | Within 5 s: chip "Last synced 22:33"; panel "SENT RECENTLY (5)" [27]. ("Sending…" was too quick to see.) | PASS |
| 11 | Check the server | Each change once | SQL: MICO-12 in "In Progress"; "Offline comment from phone" ×1; "Check seals" done; t18-photo.png ×1, qa122-site-photo.png ×1; meeting note ×1; Sara PRESENT | PASS |
| 12 | Offline changes, then airplane on/off several times while sending | No duplicates | Comment + 96 KB photo queued, then 5 quick on/off cycles: each on the server once. (Cut by airplane + adb reverse toggles; connections already open were not cut.) | PASS |
| 13 | Clash | "Needs your review", "Changed by {name} at {time}", Yours / Theirs | Phone set Priority High on MICO-13 and MICO-14 offline; Sara set Urgent through the API. Online: chip "2 need your review"; panel "MICO-13: changed priority … Yours High, Theirs Urgent, Changed by Sara Ahmed at 22:35" [31] | PASS |
| 14 | "Keep mine" | Phone's value on the server | MICO-13 = HIGH on the server, left the review list | PASS |
| 15 | "Keep theirs" | Server value stays | MICO-14 = URGENT, phone change dropped | PASS |
| 16 | Meeting-note clash, "Keep both" | Both texts kept | Not run here (covered by Task 17 e2e check 64) | NOT RUN |
| 17 | Several fields, "Done" only when all chosen | | Not run here | NOT RUN |
| 18 | Change waiting, then Sign out | Warning with "Sign out anyway" / "Cancel"; Cancel keeps you in | "2 changes haven't been sent. Sign out anyway?" with "Sign out anyway" and "Cancel" [30]; Cancel kept Omar signed in and the changes | PASS |
| 19 | Sign out, sign in as another person | Old copy gone; new person starts fresh | Sign-out deleted Omar's database (`mico360-offline:<omar>`); only the app-shell caches stay. Sara got her own database; her My Tasks (online) and her saved copy held none of Omar's own tasks (no "Contoso pump check"); offline the same. Three small Omar-keyed localStorage values stay (dashboard layout, a panel height, a menu flag: no task data) | PASS |
| 20 | 1-day limit; offline; clock +2 days | Locked screen, no data | "Offline copy locked — Your offline copy is locked — connect to the internet to keep working." with "Try again" and "Sign out"; no data shown [35] | PASS |
| 21 | Back online, "Try again" | Unlocks | Unlocked by itself as soon as it was online (Try again not needed) [37] | PASS |
| 22 | Clock set back while offline | Still locked | Still locked after the clock went back and the app reopened [36] | PASS |
| 23 | Admin turns off offline use | Copy dropped; "Synced"; offline just "Offline" | Database dropped on the next open; chip "Synced"; offline chip "Offline" [38] | PASS |
| 24 | Normal Chrome tab (not installed) opened offline | "Needs internet" card | /my-tasks in a tab: "This page needs internet. You’re offline — it opens when you’re back online." + "Try again" [32] | PASS |
| 25 | The saved copy survives an offline open | What was saved stays saved | Online, the saved copy held my-tasks, tasks, projects, activity, dashboard-priorities, chat. 7 s after opening offline, all of these were gone from it, and the meeting notes too after a visit. See bug 1 | **FAIL** |

Totals: **21 PASS, 2 FAIL, 2 NOT RUN** (25 rows).

Bugs found (details and steps in the Task 18 report):
1. Opening the app offline erases parts of the saved copy: My Tasks and the dashboard say "Couldn't load", and a meeting opened once offline fails the next time.
2. Back online, pages that showed "Couldn't load" offline don't reload by themselves; the dashboard stays on "Couldn't load your priorities" until Retry or a reload.

Not an app bug on this branch: the home-screen label "MICO360" (fixed on `feat/pwa-identity`).

Error log: not checked (the test server ran in development mode; nothing reported in its log).

## iPhone checklist for the owner

You need the iPhone, Safari, and your MICO360 Tasks sign-in. It takes about 15 minutes. Do the steps in order.

1. Open **Safari** on the iPhone and go to **task.mico360.com**. Tap **Share** (the square with an arrow pointing up; if you don't see it, tap **•••** first). Scroll down, tap **Add to Home Screen**, then tap **Add**. A MICO360 Tasks icon should appear on your Home Screen.
2. Open MICO360 Tasks from the new icon (not from Safari) and sign in. There should be no address bar at the top, and no "Keep me signed in" box.
3. Wait about a minute. On a phone the sync button at the top (left of the red **+**) is a small cloud picture, with no words. Tap your profile picture, then **Sync**. You should see **Last synced** with a time and **Everything is sent.** Close it.
4. While still online, open **My Tasks**, one task, one meeting, and the board once, so the phone keeps them.
5. Turn on **Airplane mode** (Control Centre or Settings). Go back to the app. The cloud picture at the top should now be crossed out. Tap your profile picture, then **Sync**: it should say **Offline · last synced** and a time.
6. Still offline, open **My Tasks**, one task, one meeting and the board. Each should show its information. Write down any page that says **Couldn't load** (we know My Tasks may do this; please tell us what you see).
7. Still offline: in a task, tick one checklist item and add a comment. In a meeting, add a note. Add a photo to a task. After each one, the button at the top should show a small clock with a number, and the number should go up (for example **3**). The change itself is marked **Waiting to send**.
8. Close the app fully: swipe up from the bottom, hold, and swipe the app away. Open it again from the Home Screen icon. Your changes and the same number by the clock should still be there.
9. Turn **Airplane mode** off and wait about a minute. The clock and number should go away and the plain cloud should come back. Tap your profile picture, then **Sync**: your changes should be under **Sent recently**. On your PC, open the same task and meeting: the tick, the comment, the note and the photo should each be there **once** (no copies).
10. On the iPhone, tap your profile picture, then **Log out**. If it says "… changes haven't been sent. Sign out anyway?", tap **Cancel**, wait until they are sent, then log out. Sign in again: the sign-in screen comes first and your information loads fresh.

If something looks wrong, take a screenshot and send it with the step number (for example "Step 7") and one line saying what you expected and what you saw. If a red message or the words "Needs internet" appear where you didn't expect them, include that in the screenshot.
