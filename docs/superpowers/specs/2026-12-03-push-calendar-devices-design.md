# Push on the installed website, calendar feed, Your devices — design

Owner-approved 2 Dec 2026. Website + server only (no Android app, no extension, no client accounts).
Branch `feat/push-calendar-devices` from Release v1.27.1 (44d3a352).

## 1. Notices on the installed website (Web Push)

**What the person sees**
- Settings → Notifications: a switch **"Phone notices on this device"** with one line under it saying what it
  does ("Notices from the Phone column come to this device, also when the site is closed."). Its state is
  this browser's own (each device turns it on for itself). Where the browser can't take notices it says why
  ("This browser can't show notices" / "Notices are blocked for this site in the browser's settings").
- The installed app (its own window) shows a one-time banner: "Get notices on this device? — Turn on / Not now".
  Either choice hides it for good on that device.
- A notice shows the title and the text; tapping it opens the task (`/my-tasks?task=<id>`) or the meeting
  (`/meetings/<id>`), else the Notifications page. An open window of the site is used when there is one.

**How it works**
- Standard Web Push: VAPID (RFC 8292) and the `aes128gcm` payload encryption (RFC 8291), written with
  `node:crypto` (see Ruling R1). No Firebase.
- The server makes one P-256 VAPID key pair the first time it is needed and keeps it in `system_settings`
  (`webPush.vapid`), the private key sealed with the app's secret box. Only the public key ever leaves the
  server (`GET /web-push/key`). The private key is never logged.
- `web_push_subscriptions`: one row per browser subscription (endpoint, its two keys, the person, the sign-in
  it was made in, user agent, created/last seen). The endpoint is unique (by its SHA-256).
- Delivery goes through the existing notification pipeline: the push sender the notification service and the
  held-notice release use becomes a fan-out to FCM (when configured, as today) **and** Web Push. So the
  "Phone" column, required kinds, quiet hours and Pause apply exactly as for the phone.
- A push service answering 404 or 410 means the subscription is gone: its row is removed.

## 2. Calendar feed

- Settings → Calendar & dates: **"Calendar feed"** — "Add your tasks and meetings to Outlook, Google Calendar
  or your phone's calendar." Buttons: **Make my calendar link** (first time), then the link with **Copy**,
  **Reset link** (asks first: the old link stops working) and **Turn off**.
- `calendar_feeds`: one row per person: SHA-256 of the secret (unique, for lookup) and the secret sealed with
  the secret box (so Settings can show the link again — Ruling R6).
- `GET /api/v1/calendar-feed/<secret>.ics` needs no sign-in. It is rate limited per address, and an unknown,
  reset or turned-off link, or an account that is no longer active (or is a client account), answers 404.
- Contents (`lib/ics.ts`, a new `buildIcsFeed` beside `buildIcs`):
  - the person's assigned tasks with a due date, not finished (`completedAt` null), not deleted or archived,
    in a live project — all-day events on the due day (a due date is a calendar day, `lib/due-date.ts`);
  - meetings they are invited to and haven't declined (and meetings they organise), not deleted, not
    cancelled or draft — with start, end, place, the Teams/online link and a link back to the meeting;
  - window: 30 days back to 12 months ahead.
- The URL path is the only place a secret may appear in a URL; the server's own logs show it as
  `/api/v1/calendar-feed/[hidden]`.

## 3. Your devices

- Settings → Security & session: **Your devices** — each place the person is signed in: browser/app and system
  (from the user agent), the IP address, first signed in, last used; "This device" marked. **Sign out** on each
  other row, and **Sign out all other devices**.
- Administrators: User Management → person → **Devices**, the same list with **Sign out** and **Sign out all**.
- A device is a refresh-token family (one sign-in and every token rotated from it). Fingerprint keys of the
  Android app are listed as their own rows ("Fingerprint sign-in") so they can be ended too.
- Signing a device out takes effect at once:
  - every token of the family is revoked;
  - an `ended_sessions` row is written; access tokens now carry the family (`sid`) and the sign-in check
    refuses a token whose family has ended (cached 10 s, forgotten at once on this server);
  - its live socket connections get `session:ended` and are closed (sockets join a `session:<sid>` room);
  - its web-push subscriptions and the phone push tokens registered in that sign-in are removed.
- Each sign-out is written to the audit log (`auth.device.signed_out` / `auth.device.signed_out_others`), with
  who did it (the person or an administrator).
- New sign-ins save the user agent and IP on their refresh tokens (the columns existed but were empty).

## For all three
- Staff only: every new route has a class in `companies/route-classes.ts` (`own`, `admin` or `public`) and is
  therefore refused to client accounts by the client route table.
- Plain English in the UI. Demo names only Contoso, Fabrikam, Northwind.

## Routes

| Route | Class |
|---|---|
| `GET /web-push/key` | own |
| `POST /web-push/subscriptions` | own |
| `POST /web-push/subscriptions/remove` | own |
| `GET /users/me/calendar-feed` | own |
| `POST /users/me/calendar-feed` | own |
| `DELETE /users/me/calendar-feed` | own |
| `GET /calendar-feed/:file` | public |
| `GET /users/me/devices` | own |
| `POST /users/me/devices/:id/sign-out` | own |
| `POST /users/me/devices/sign-out-others` | own |
| `GET /users/:id/devices` | admin |
| `POST /users/:id/devices/:deviceId/sign-out` | admin |
| `POST /users/:id/devices/sign-out-all` | admin |

## Rulings

- **R1 Web Push in `node:crypto`, no library.** — What: VAPID ES256 JWT and RFC 8291 `aes128gcm` written by hand
  (~150 lines, like the FCM transport). Why: no new dependency for the Hostinger build (lockfile/antivirus
  trouble before), same style as `fcm-transport.ts`. A unit test reproduces the RFC 8291 Appendix A example
  byte for byte, another decrypts as a browser would, and the e2e stand-in push service decrypts real pushes
  and verifies their VAPID signature. Cost if wrong: notices don't arrive
  (push services reject the request); nothing else breaks, and swapping in `web-push` 3.6.7 is a one-file change.
- **R2 Web Push is always on** (no env switch). — Why: the key pair is made by the server itself, nothing to
  configure. Cost if wrong: an admin can't switch it off centrally; each person can switch it off per device.
- **R3 Per-device switch remembered by the browser's own subscription** plus a local "who turned it on" flag;
  a different person signing in on the same browser doesn't inherit it. Signing out on this device turns its
  notices off (the subscription is removed first). Cost if wrong: someone re-enables after each sign-in.
- **R4 Banner only in the installed app** (display-mode standalone), once per device, hidden by either choice,
  and not shown when the browser has blocked notices. Cost if wrong: people in a normal tab find it in Settings.
- **R5 Tap target** — the server puts the path in the push: task → `/my-tasks?task=<id>`, meeting →
  `/meetings/<id>`, anything else → `/notifications`. Cost if wrong: a tap opens the list instead of the item.
- **R6 Feed secret hashed for lookup and also sealed** (secret box) so Settings can show the link again; lookup
  is by SHA-256 then a constant-time compare. Cost if wrong: a database leak together with the secret-box key
  exposes the feeds (same exposure as the AI keys) — Reset link fixes it.
- **R7 Feed rate limit: 30 a minute per IP address** (calendar apps poll every 15 min – 24 h). Cost if wrong:
  a large office behind one address with many subscribers sees 429s; raise the number.
- **R8 Feed includes meetings the person organises** even without an attendee row (unless they declined their
  own), and leaves out DRAFT and CANCELLED meetings (COMPLETED ones stay as history). Tasks are all-day events
  on their due day. The feed has no attendees or
  organizer lines (no RSVP buttons in calendar apps). Cost if wrong: an organiser misses their own meeting.
- **R9 Turned-off / reset / inactive / client = 404**, the same answer as an unknown link (says nothing).
- **R10 "Approximate place" is the IP address** — no geo-IP database ships with the server and no outside service
  is asked (privacy). Cost if wrong: people see an address, not a city; a GeoLite database can be added later.
- **R11 "Last used" is the newest token of the family** (each renewal makes one — at most every 15 minutes while
  a page is open). Cost if wrong: up to 15 minutes stale.
- **R12 Immediate sign-out via `ended_sessions` + `sid` claim.** Access tokens made before this release have no
  `sid`; they still end within 15 minutes (their refresh is revoked). Normal Log out is unchanged (its access
  token still lives out its ≤15 minutes, so the Android app's sign-out steps keep working). Cost if wrong: one
  extra indexed lookup per request per 10 s per session.
- **R13 Fingerprint keys listed as their own devices;** "Sign out all other devices" ends them too. Cost if
  wrong: a phone has to turn fingerprint sign-in on again.
- **R14 Phone push tokens and web-push subscriptions remember the sign-in they were made in** (new nullable
  `familyId` column) so a signed-out device stops getting notices. Tokens from before the release have none and
  stay until the phone signs out itself. Cost if wrong: an old phone may still get a notice until it signs out.
- **R15 Audit:** every device sign-out (own or an administrator's) is audit-logged; listing is not. Making,
  resetting and turning off a calendar link are audit-logged too (never the secret).
- **R16 Push endpoints are an allow-list** of the browsers' push services (FCM, Mozilla, Windows, Apple) over
  https, so a made-up subscription can't make the server post to an internal address. `WEB_PUSH_TEST_HOSTS`
  adds a local stand-in for tests and is ignored in production. Cost if wrong: a browser on another push
  service is told "This browser's notice service isn't supported".
- **R17 This device can't be signed out from the list** (409 — use Sign out), so nobody locks themselves out by
  mistake; "Sign out all other devices" keeps it. An administrator's "Sign out of every device" ends them all.
- **R18 The VAPID subject** is `mailto:SUPPORT_EMAIL` (or APP_URL when it has no address). No env switch.
- **R19 Turning notices on is remembered per person on the device** (local "who turned it on"); a page load
  re-saves an on subscription (silently) so the server follows a new sign-in on the same browser.
- **R20 Pushes are best effort:** an unreachable push service never fails a notice; urgency is high for meeting
  reminders, normal otherwise; the notice's tag becomes the push topic.
- **R21 A lost key pair is replaced.** The VAPID private key is sealed with the app's secret box; if
  SECRETS_ENCRYPTION_KEY / JWT_ACCESS_SECRET changes, it can't be opened. The server then makes a new pair,
  removes every subscription (they were made with the old key) and the website re-subscribes each browser with
  the new key at its next page load. Cost if wrong: after a secret change, notices stop until each device opens
  the site once.

## Owner / Hostinger notes
- Nothing to switch on. Web Push needs the site on https (it is).
- Hostinger's own access logs will contain calendar-feed links (as they do client-page links); our logs hide them.
- Calendar apps poll on their own schedule (Google: up to 24 h). The Settings card says so.
