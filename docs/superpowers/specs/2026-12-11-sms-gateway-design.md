# SMS alerts for Super Urgent tasks (Android SMS Gateway) — design

Date: 11 Dec 2026 · Branch: feat/sms-gateway (from v1.35.0) · Ships as 1.36.0 (website and server only).

Owner decisions are marked **(owner)**. Calls I made are marked **(my call)** — the owner should check them.

## 1. What it does

A new task priority, **Super Urgent**, above Urgent. When a task is Super Urgent, the people assigned to it get
SMS text messages on their phones (if they switched SMS on and gave a mobile number): one at once, reminders
before it is due and one a day while it is overdue. The messages go out through **Android SMS Gateway**
(capcom6/android-sms-gateway): an Android phone with a SIM card and the SMS Gateway app sends them.

SMS is an extra channel: the bell, emails and phone/browser pushes stay exactly as they are.

## 2. The gateway (from its docs, checked 11 Dec 2026)

- The same API in every mode; only the base address differs: cloud `https://api.sms-gate.app/3rdparty/v1`,
  private server `https://<domain>/api/3rdparty/v1`, local `http://<phone-ip>:8080`. HTTP Basic sign-in with the
  username and password the phone app shows.
- Send: `POST <base>/messages` with `{ id, phoneNumbers: ["+968…"], textMessage: { text }, withDeliveryReport: true, ttl }`
  → 202 with the message state. `id` ≤ 36 characters (client-go `validate:"max=36"`). 503 = the queue is full.
- Status: `GET <base>/messages/{id}` → `state` Pending | Processed | Sent | Delivered | Failed | Cancelling |
  Cancelled, and `recipients[]` with `phoneNumber`, `state`, `error`.
- Webhooks: `POST <base>/webhooks { url, event }`, one per event; `GET <base>/webhooks` lists them. Events used:
  `sms:sent`, `sms:delivered`, `sms:failed` (and `sms:cancelled` is understood if registered by hand). Body:
  `{ id, webhookId, event, deviceId, payload: { messageId, recipient, sentAt | deliveredAt | failedAt, reason } }`.
  `X-Signature` = hex HMAC-SHA256(signing key, raw body + `X-Timestamp`), `X-Timestamp` in Unix seconds. The phone
  retries a webhook that is not answered 2xx within 30 s. The webhook address must be HTTPS.
- Basic sign-in is called "legacy" by the docs (JWT recommended) but works on every server; **(my call)** we use
  Basic: it is what the phone app shows and needs no token refresh.

## 3. Super Urgent (owner)

- `enum Priority { LOW NORMAL HIGH URGENT SUPER_URGENT }`, label **"Super Urgent"**. Urgent is unchanged.
- The enum is shared by five columns (tasks, projects, action items, task templates, project template tasks), so the
  migration widens all five. **(my call)** Only tasks may be Super Urgent: the project, action item, meeting note
  and template routes keep their four choices (a Super Urgent template would let anyone make Super Urgent tasks).
- Look: a red badge with a lightning icon (lucide `Zap`) and a red left edge on cards and table rows; sorts first
  everywhere (task lists, boards, My Tasks, calendar chips, table view, search, dashboard priorities, daily email,
  PDFs and Excel exports, imports, bulk change, filters, saved views, MICO AI and Describe task).
- Who may **set or remove** it (owner): administrators, company Managers (their companies' projects) and the
  project's managers — the existing `canManageProject` rule, which already has the company-Manager leg. The server
  refuses anyone else with 403 "Only managers can set Super Urgent." (also "…can remove Super Urgent."). Others
  can still edit everything else on a Super Urgent task. The forms show the choice greyed with "Only managers can
  set Super Urgent". The check sits in the task service, so the website, bulk change, MICO AI, imports, notes made
  into tasks and templates all go through it.
- **(my call)** Weights (project completion, KPIs): Super Urgent counts with the project's Urgent weight.
- **(my call)** A copy made by Duplicate, a merge, or the next copy of a repeating task keeps the priority it was
  given by whoever was allowed to set it (no extra check there). **Owner, 11 Dec:** for Duplicate (the form and Bulk
  Duplicate) only when the copy stays in the same project; copied into another project by someone who may not set
  Super Urgent there, the copy is Urgent (administrators, company Managers and that project's managers keep it).
- Older Android app and Chrome extension versions do not know the new value; they show it as best they can
  (they are not updated in this release; owner 31 Oct: website first).

## 4. Who gets an SMS (owner)

An SMS goes only when all hold:
1. An administrator configured the gateway, sent a successful test with the current details, and switched SMS on.
2. The person switched on "SMS for Super Urgent tasks" and has a valid mobile number.
3. The person is assigned to the task **now** (checked again when the message is about to go), is active and not
   deleted, and is a staff account (client accounts never get any).
4. The task is open (not done, not deleted, merged or archived; its project not archived) and Super Urgent.

The person who made the change is not texted about their own action — the bell does the same
(`visibleTaskRecipients` skips the actor). Reminders still reach them.

## 5. What is sent and when (owner defaults; administrators can change them)

| Kind | When |
|---|---|
| Assigned (as Super Urgent) | At once, when a person is assigned to a Super Urgent task |
| Became Super Urgent | At once, when an assigned task becomes Super Urgent |
| Due in 24 h / Due in 2 h | That long before the task's due moment (the times are editable: add, change, remove) |
| Overdue | One a day at 09:00 company time while it is overdue, at most 7 per task per person |

Rules:
- Never more than **one SMS per task per person per hour**: a message that would break it waits until the hour is up.
- **Due moment (my call):** tasks have a due **day**, not a time. A task is due at the **end of the working day** on
  its due day (the company's working hours end, e.g. 17:00, company time zone), so "due in 2 h" comes at 15:00.
  It is overdue from the next day (as the rest of the app says). The SMS says the day: "due 12 Dec".
- **First message window (my call):** the "at once" message is made only within 60 minutes of the assignment or the
  change (so switching SMS on later does not send old news); reminders cover the rest.
- A before-due reminder whose time came before the task became Super Urgent (or before the person was assigned) is
  not sent: the first message already says when it is due.
- **Newer replaces older (my call):** a new reminder for a task and person cancels their older reminders still
  waiting (e.g. one held overnight) — "Replaced by a newer reminder" — so they never get two at once.
- **Overdue cap (my call):** the 7 counts per due date; moving the due date starts a fresh count. Overdue
  messages are not made up for days the server missed.
- **Reschedule:** changing the due date cancels the reminders waiting for the old one; new ones follow the new date.

### Quiet hours and Pause (owner)

The person's quiet hours and Pause from Notification & Scheduling (`notify-policy/delivery.ts`: `quietSpecFor`,
`quietEnd`, `pauseUntil`, read with `contextFor`) are reused:
- The first message (Assigned / Became Super Urgent) goes at once, even in quiet hours.
- Reminders wait until the person's quiet hours end (status "Held (quiet hours)").
- Pause holds both. **(my call)** When the Pause ends, a held first message goes at once; held reminders also wait
  for any quiet hours after the Pause.

## 6. The text (owner)

Plain text, e.g. `MICO360 SUPER URGENT: #PMP-482 Pump check - due 12 Dec. https://task.mico360.com/tasks/ck…`
- Reminders start "MICO360 SUPER URGENT reminder:", overdue ones "MICO360 SUPER URGENT, OVERDUE:".
- The task's number is its key (#PMP-482); no due date → "no due date"; the year is added when it is not this year.
- **(my call)** A plain hyphen instead of the long dash, so an English message stays in the GSM alphabet (the long
  dash would turn the whole message into Unicode and halve its room).
- The title is cut (with "...") so the message fits two SMS: 306 GSM characters (extension characters count two),
  or 134 Unicode characters when the title has Arabic or other non-GSM letters.
- **Link (my call):** `APP_URL/tasks/<id>`; the website gets a small `/tasks/:id` address that opens the task in My
  Tasks (the same place the daily email's links open).
- The text is written again just before sending, so a renamed task or a changed date is current.

## 7. Reliability

- **Outbox** `sms_messages`: one row per person per event, `dedupeKey` unique, so a duplicate cannot be made:
  - first: `f:<task>:<user>:<episode start ms>` · before: `b:<task>:<user>:<due day>:<minutes>` ·
    overdue: `o:<task>:<user>:<due day>:<day>` · test: `t:<uuid>`.
- The gateway message `id` is the row's id (a cuid, 25 characters), so a resend after a lost answer is the same
  message. **(my call)** A 409 answer to a resend counts as accepted.
- **Sweep** (`sms-sweep`, every minute, one server at a time with the job lease like the other sweeps, and started
  at once after a task is created, changed, moved or (un)assigned): plans, cancels what no longer applies, sends
  due rows (50 a run), checks statuses, and once a day deletes rows older than 90 days.
- Super Urgent since: `tasks.superUrgentAt` (and `superUrgentById`) is stamped by the task service when it becomes
  Super Urgent; the sweep also stamps any it finds without one (rows written by other paths) and clears it when the
  priority goes down.
- **Retries:** a network error, a 5xx (503 queue full) or a refused sign-in is retried 3 times, after 1, 5 and 30
  minutes, then the row is Failed with the reason in plain words. A 400 (the gateway refused the message) fails at once.
- **Delivery:** webhooks set Sent (by the phone), Delivered, Failed (+ reason) or Cancelled. A row with no news
  10 minutes after it was handed over is checked with `GET /messages/{id}` every 10 minutes until Delivered/Failed
  or 24 hours; after that it stays "Sent" with "No delivery report".
- **Stops:** waiting and held rows are cancelled (with the reason) when the task is completed, deleted, merged or
  archived, its project archived, it is no longer Super Urgent, the person is no longer assigned, their account is
  disabled or deleted, they switched SMS off or their number became invalid, the due date changed, a before-due
  reminder's due moment passed while it waited, or an administrator switched SMS off. Nothing is sent to a deleted
  or disabled account.

## 8. Settings (owner, details my call)

**System Settings → SMS** (`/admin/settings/sms`, administrators):
- Server address (default the cloud address), Username, Password, Webhook signing key (optional).
- Credentials are kept in `system_settings` under `sms.gateway`, the password and signing key sealed with the app's
  secret box (`secretBoxFromEnv`, AES-256-GCM, the same as the Google Drive backup connection). The password and key
  are never sent to the browser: the page shows "Saved" and Replace.
- "Send test SMS" to a number. "SMS on" can be switched on only after a successful test (the gateway accepted the
  test message) with the current details; changing any detail turns SMS off and asks for a new test.
- Delivery reports: the webhook address (`API_BASE_URL/api/v1/sms/webhook`) to paste into the phone app, and a
  **Register delivery reports** button that registers `sms:sent`, `sms:delivered` and `sms:failed` through the
  gateway's webhooks API (skipping any already there) and shows what is registered.
- Reminder times (`sms.reminders`): before-due times (1 to 6 of them, 15 minutes to 7 days), the overdue time
  (09:00) and the most overdue messages (7). **(my call)** the one-per-hour limit is fixed.
- **SMS log** (`/admin/settings/sms/log`): recipient name + masked number (+968 ••••1234), task (#key + title, link),
  kind, created / sent / delivered times, status (Waiting, Held (quiet hours / paused), Sent, Delivered, Failed +
  reason, Cancelled + why), filters (status, dates, person, task), pages of 50. Administrators only.

**Settings → Notifications** (everyone): "SMS for Super Urgent tasks" — mobile number with a country list (Oman +968
first), checked before saving and kept as +E.164, and the switch (off by default; it needs a valid number).
No SMS code is sent to verify the number (owner). **User Management → Edit user**: administrators can enter or fix a
person's number and switch.

**(my call)** Phone numbers: Oman numbers must be 8 digits starting with 7 or 9 (mobiles); other countries are
checked by length; a number typed with + or 00 picks its own country.

## 9. Security

- Sealed credentials; the password and signing key never leave the server; the settings API never shows `sms.*`.
- Webhook (`POST /api/v1/sms/webhook`, public): with a signing key saved, the signature and a timestamp within
  5 minutes are required (constant-time comparison). Without a key, only messages we sent are looked at, and only
  through the gateway: the webhook just asks the sweep to check that message's status with `GET /messages/{id}`.
- The test SMS route is limited to 5 a minute per administrator. Configuration changes, switching on/off,
  registering webhooks, test sends and number changes made by administrators are written to the audit log with
  masked numbers and never the password.
- Logs never carry full numbers or credentials (masked numbers only; the gateway's answers are not logged raw).
- **(my call)** The gateway address must be http(s); plain http is allowed (local mode on the office network) and
  the page warns that only HTTPS keeps the password private on the way.

## 10. Not in this release

- No SMS replies or two-way messages; no other priorities by SMS; no SMS code to verify numbers (owner).
- The Android app and Chrome extension are not changed (web-first); they show Super Urgent tasks with their old
  priority words where they cannot read the new value.
- One gateway (one phone or one cloud account) for all companies.
