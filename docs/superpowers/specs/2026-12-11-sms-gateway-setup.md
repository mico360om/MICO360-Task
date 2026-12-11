# SMS alerts — setup (Android SMS Gateway)

For administrators. Ships in 1.36.0 (website and server). Design: `2026-12-11-sms-gateway-design.md`.

## 1. The phone

1. Use an Android phone with a SIM that can send SMS (a local Omantel/Ooredoo SIM for Oman numbers). Keep it charged, on Wi-Fi or mobile data, and turn off battery saving for the app.
2. Install **SMS Gateway for Android** (capcom6, from Google Play or https://sms-gate.app) and open it.
3. Choose one mode:
   - **Cloud server** (easiest): turn on *Cloud server* in the app. It shows a **Username** and **Password**. The server address is `https://api.sms-gate.app/3rdparty/v1` (already filled in on our page). In this mode each message — task title, number and link — passes through sms-gate.app's servers on its way to the phone.
   - **Private server**: your own gateway server; use its address ending in `/3rdparty/v1`.
   - **Local server** (the phone itself) is not suitable: our server on Hostinger can't reach a phone on a private network. On the live site the address must start with `https://` and can't be a local or private network address.
4. Optional but recommended: in the app's settings set a **Signing key** for webhooks (any long random text). Copy it.

## 2. The website

1. Sign in as an administrator → **System Settings → SMS → Open SMS**.
2. **Gateway details**: server address, username, password, and the signing key if you set one. **Save details.** The password and key are stored encrypted and show only as *Saved* afterwards (Replace to change them).
3. **Send test SMS** to your own mobile. It must reach the gateway before SMS can be switched on. Changing any detail later switches SMS off until a new test passes.
4. Switch **SMS alerts** on.
5. **Register delivery reports**: registers `sms:sent`, `sms:delivered` and `sms:failed` with the gateway, pointing at the webhook address shown on the page (`<server>/api/v1/sms/webhook`). Without it, the server still checks each message's status itself (from 10 minutes after sending, for up to 24 hours).
6. **Reminder times** (optional): hours before due (default 24 and 2), the overdue time (default 09:00 company time) and how many overdue reminders (default 7).

## 3. People

- Each person: **Settings → Notifications → SMS**: country (Oman +968 first), mobile number, and the switch **SMS for Super Urgent tasks** (off by default). No verification code is sent.
- Administrators: **User Management → Edit user → SMS**, same fields (audited; numbers are masked in the audit log).

## 4. What is sent

- When someone is given a Super Urgent task, or their task becomes Super Urgent (not to the person who did it).
- Before it's due (24 h and 2 h; "due" = the end of the project's working day on the due date) and once a day while overdue.
- At most one SMS per task per person per hour. Quiet hours hold reminders (the first message still goes at once); Pause holds everything.
- Text: `MICO360 SUPER URGENT: #KEY title, due date, link` — at most 2 SMS parts.
- Done, cancelled, deleted, archived tasks, a person unassigned, the switch turned off, or the priority lowered: waiting messages are cancelled.
- Failed sends retry after 1, 5 and 30 minutes, then show as Failed in the **SMS log** (System Settings → SMS → Open SMS log). The log keeps 90 days.

## 5. Checking it

- SMS log: every message, its status (Waiting, Held, Sent, Delivered, Failed, Cancelled) and the reason.
- Developers: `node "Web Portal/backend/e2e/sms-gateway-e2e.mjs"` against a running server (it starts a fake gateway on port 4590).

## Limitations

- One gateway (one phone) for the whole site; its SIM's sending limits and costs apply.
- Without a signing key, delivery reports are only a hint: the server confirms each one by asking the gateway.
- The Android app and the Chrome extension were not updated: they don’t know Super Urgent yet. The Android app (still 1.20) shows no priority label on a Super Urgent task, and a manager who changes it there to Urgent ends its SMS alerts.
- Super Urgent is for tasks only (not projects, templates or action items) and counts as Urgent in weights and KPIs.
