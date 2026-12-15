# WhatsApp notifications — design (15 Dec 2026)

Owner request: "WhatsApp notifications. Urgent alerts by WhatsApp as well as SMS."

Provider (my call, the owner may change it): **Meta's official WhatsApp Business Cloud API** —
`POST https://graph.facebook.com/v21.0/{phone-number-id}/messages` with **template messages** (a business may start a
WhatsApp conversation only with a template Meta approved). No unofficial WhatsApp tools, ever. No real keys exist: the
administrator enters them in System Settings → WhatsApp. Tests and the e2e use a fake Meta server
(`WHATSAPP_GRAPH_URL`, default `https://graph.facebook.com/v21.0`).

## What the owner must do at Meta (shown on the settings page too)

1. A Meta Business account (business.facebook.com), verified.
2. A WhatsApp Business account and **a phone number used only for this** (it can't stay on the WhatsApp app).
3. A Meta app (developers.facebook.com, type Business) with the WhatsApp product; a **System User** with a
   **permanent access token** (whatsapp_business_messaging + whatsapp_business_management).
4. Copy the **Phone number ID** and **WhatsApp Business account ID** into System Settings → WhatsApp, with the token.
5. Create and get approved the message templates below (names and language as in the settings).
6. Optional: delivery reports — in the app's WhatsApp → Configuration, Callback URL
   `API_BASE_URL/api/v1/whatsapp/webhook`, Verify token as shown in the settings, subscribe to `messages`; paste the
   app's **App secret** into the settings (reports are checked with `X-Hub-Signature-256`).

## Message kinds (same as SMS)

| Group (`WaKind`) | SMS kinds | Default template | Category | Switch default |
|---|---|---|---|---|
| superUrgent | ASSIGNED, BECAME, BEFORE, OVERDUE | `mico360_super_urgent` | Utility | on |
| meeting | MEETING | `mico360_meeting_soon` | Utility | off |
| approval | APPROVAL | `mico360_approval_waiting` | Utility | off |
| urgentOverdue | URGENT_OVERDUE | `mico360_urgent_overdue` | Utility | off |
| system | SYSTEM | `mico360_system_alert` | Utility | off |
| signIn | SIGNIN | `mico360_sign_in_code` | **Authentication** | on (needs the template name) |
| test | TEST | `hello_world` (`en_US`, Meta makes it for every new account) | — | — |

Every utility template has two body placeholders: `{{1}}` = the alert (the SMS text without its link and without the
leading "MICO360"), `{{2}}` = the link. Suggested texts (English, language `en`):

- superUrgent: `MICO360 Tasks - Super Urgent task\n\n{{1}}\n\nOpen the task: {{2}}`
- meeting: `MICO360 Tasks - your meeting starts soon\n\n{{1}}\n\nOpen the meeting: {{2}}`
- approval: `MICO360 Tasks - waiting for your approval\n\n{{1}}\n\nOpen it: {{2}}`
- urgentOverdue: `MICO360 Tasks - Urgent task overdue\n\n{{1}}\n\nOpen the task: {{2}}`
- system: `MICO360 Tasks - system alert for administrators\n\n{{1}}\n\nOpen: {{2}}`
- signIn (Authentication, Meta's fixed text): `{{1}} is your verification code.` + "Copy code" button; sent with the code
  as the body parameter and the button's url parameter. Without a sign-in template name, codes never go by WhatsApp.

## Settings (System Settings → WhatsApp, `/admin/settings/whatsapp`, administrators)

Stored in `system_settings` key `whatsapp.config`; the access token and app secret sealed with the app's secret box
(like the SMS gateway password) and never sent back — only "Saved". Like SMS: switching on needs a successful test with
the current details; changing a detail switches WhatsApp off. The verify token is random (made on first save), shown.

Status chip: **Not set up** (no details) · **Off** · **Working** (on, last send fine) · **Last error** (on, the last
system-level error is newer than the last success — a bad token, a missing template, Meta unreachable; a person's
number not being on WhatsApp is not a system error).

API (all `admin` in route-classes unless said):
- `GET /whatsapp/config` → view `{ configured, phoneNumberId, businessAccountId, tokenSaved, appSecretSaved, verifyToken,
  webhookUrl, enabled, tested, testedAt, testedTo, templates, kinds, status, lastOkAt, lastError, lastErrorAt, problem }`
- `PUT /whatsapp/config` `{ phoneNumberId, businessAccountId, token?, appSecret? (null removes) }` → `{ data: view, meta: { changed, turnedOff } }`
- `PUT /whatsapp/config/enabled` `{ enabled }`
- `PUT /whatsapp/templates` `{ superUrgent|meeting|approval|urgentOverdue|system|signIn|test: { name, language } }` (signIn name may be empty)
- `PUT /whatsapp/kinds` `{ superUrgent, meeting, approval, urgentOverdue, system, signIn }` (booleans)
- `POST /whatsapp/config/test` `{}` → the test template to the administrator's **own** mobile number (Settings →
  Notifications); `{ ok, reason, to, message, view }`. 5 a minute.
- `GET /whatsapp/usage` → `{ today, thisMonth, lastMonth }` each `{ accepted, delivered, failed, blocked }` (WhatsApp rows only;
  the SMS usage now counts SMS rows only).
- `GET /whatsapp/webhook` (public): Meta's subscribe check (hub.verify_token) → the challenge as text, else 403.
- `POST /whatsapp/webhook` (public): raw body; checked with the app secret (`X-Hub-Signature-256: sha256=…`). Bad or
  missing signature → 401; no app secret saved → 200 and ignored. `statuses[]`: sent → Sent; delivered/read →
  Delivered; failed → Failed (+ SMS fallback, below).

## Per person (Settings → Notifications → SMS card)

`users.urgentChannel` (`SMS` | `WHATSAPP` | `BOTH`, default `SMS`) and `users.whatsappFallback` (default true).
While WhatsApp is on, the card's switch becomes **"Urgent alerts by: Off / SMS / WhatsApp / SMS and WhatsApp"** (Off =
the existing `smsUrgent` false) and, for WhatsApp, a tick **"If WhatsApp doesn't work, send an SMS instead"**. While
WhatsApp is off the card is exactly as today. `GET/PUT /sms/me` carry `urgentChannel`, `whatsappFallback` and
`whatsappAvailable`. The same number (`smsPhone`, E.164, Oman +968 default) is used; the allowed countries apply too.

Sign-in code: Settings → Security gets a third choice **WhatsApp** (`signInCodeBy = 'WHATSAPP'`), shown only while
WhatsApp is on, its sign-in kind on and a sign-in template is named. A WhatsApp code that fails goes by SMS if SMS can
take it, else by email (as today).

## Sending (one outbox: `sms_messages`)

New columns: `channel` (`SMS` | `WHATSAPP`, null = not sent yet: the person's choice decides when it goes) and
`providerMessageId` (Meta's `wamid`, indexed, for delivery reports). Planning is unchanged (one row per alert per
person); it runs while SMS **or** WhatsApp is on, and a kind is planned while its SMS **or** WhatsApp switch is on.

At send time (after quiet hours / Pause holds, the hourly limit and the allowed countries — exactly as SMS):
- choice SMS → by SMS (as today).
- choice WHATSAPP / BOTH and WhatsApp can take this kind (on, kind switch on, template named) → by WhatsApp, the row
  becomes `channel = WHATSAPP`. Meta accepted it → Sent (no status polling; delivery reports, if set up, make it
  Delivered / Failed). BOTH → also a follow-up SMS row (`wf:<row id>`, channel SMS) that skips the hourly limit.
- WhatsApp failed (Meta error, number not on WhatsApp — now or later by a delivery report) or can't take the kind
  (not set up, off, kind off, no template) → **SMS fallback** when the person allowed SMS (BOTH, or WHATSAPP with the
  fallback tick) and SMS can take the kind: a follow-up SMS row `wf:<row id>`; the WhatsApp row is kept Failed with the
  reason and is not reported as "not delivered" (the SMS is). No fallback allowed → Failed (task alerts then tell the
  managers as today).
- WhatsApp rows are never retried (urgent: the SMS fallback is quicker) and never counted as "no delivery report".

SMS log: a **Channel** column (SMS / WhatsApp) and filter; the Excel export gets the column.

## Tests

Unit: config (sealing, test-before-on, status chip), client (fake fetch: request shape, error words, recipient vs
system errors), text params, webhook signature, service routing (SMS / WhatsApp / both / fallback / quiet hours /
kind off), routes (admin-only, never the token, own-number test, webhook verify + signature), sign-in. Migration order.
e2e `backend/e2e/whatsapp-e2e.mjs` with a fake Meta server, against MySQL and MariaDB.
