# Meeting rooms stage 2 — "MICO360 Room Display" door app (plan)

Spec: `docs/superpowers/specs/2026-12-03-meeting-rooms-design.md` (Stage 2 + owner decisions). Server side is
done in 1b (`/door/pair`, `/door/status`, `/door/heartbeat`, `/door/actions`, `/door/qr`, socket.io with
`auth.doorToken` → `door:ready` / `door:changed` / `door:unpaired`). The web `/door` screen
(`Web Portal/frontend/src/pages/DoorPage.tsx` + `components/rooms/DoorScreen.tsx`) is the model to match.

## Shape
- New folder `Room Display App/` (not an npm workspace, like `Android App/`): Expo 51 / RN 0.74.5, app id
  `com.mico360.roomdisplay`, name "MICO360 Room Display", own icon, landscape only. The staff app is untouched.
- Packages from Expo 51's compatible set via `npx expo install`: expo-secure-store, expo-keep-awake,
  expo-navigation-bar, expo-status-bar, expo-battery, expo-application, @react-native-community/netinfo,
  react-native-svg (QR), react-native-safe-area-context; plus socket.io-client and qrcode-generator 1.4.4 (the
  website's QR package).
- Config plugins: `with-boot-receiver` (RECEIVE_BOOT_COMPLETED + a tiny Java BroadcastReceiver that starts
  MainActivity) and `with-lan-cleartext` (copied from the staff app: plain http only to office/local servers).

## Plain TypeScript first (vitest, tests before code)
1. `door-types.ts` — DoorStatus copy; drift test against the server's `room-door.ts` field list.
2. `door-view.ts` — state word, colour fallback, minutes left, "Next…" line, rest-of-today list, and the buttons
   (Book 15/30/60, Check in, Extend +15/+30, End now) enabled only when online and not busy.
3. `clock.ts` — 12-hour time in the building's time zone (Intl parts → "h:mm AM").
4. `connection.ts` — online = last request ok AND socket up AND network up; "Reconnecting" otherwise; the last
   known status stays on screen; retry delay 2 s → 4 s → … → 30 s; door actions refused while offline (never
   queued).
5. `night.ts` — dim outside the room's open hours/days (server adds `hours` to the door status; default when a
   room has no hours: 7 PM – 7 AM).
6. `server-address.ts` — the "Server" field (default `https://task.mico360.com`) → API base + socket URL; https,
   or http only to a private address; drift test against the staff app's rules.
7. `door-api.ts` — fetch with the `X-Door-Token` header and a timeout; `DOOR_UNPAIRED` → back to pairing.

## Screens
- Pair: Server + Pairing code → token in expo-secure-store (with the server address).
- Door: left half the room's colour (Free / Busy / Starting soon, current meeting or "Booked", time left),
  right half Rest of today + message + buttons; PIN pad / QR / anyone dialog; "Reconnecting…" pill.
- Unpair: long-press the room name 3 s → confirm dialog → token deleted.
- Kiosk: keep awake, status bar hidden, navigation bar hidden (sticky immersive), dim overlay at night (tap to
  light up for a minute), start on boot.
- Heartbeat every 60 s with battery (expo-battery) and app version (expo-application).

## Server (small, additive)
- `DoorStatus.hours = { openFrom, openUntil, openDays }` (minutes from midnight / weekdays) for night dimming;
  the web type gets the field too. Unit test for the helper.

## Tests on the emulator (AVD pixel_tablet, android-34, port 5622)
Local server on 4817 (DB copy of mico360_audit + migrate deploy), `adb reverse tcp:4817 tcp:4817`, test APK =
`assembleRelease` signed with the debug key. Prove: pair → status → a meeting made by API appears live → Book
now with PIN → Check in → End now → offline shows Reconnecting with buttons disabled → heartbeat in tablet
health. Screenshots in `D:/mico-release/audit-tools/out-room-display/`.

## Docs
`Room Display App/SETUP.md` (plain English: install, pair, device-owner lock-task by cable or MDM, undo),
CHANGELOG `[Unreleased]` line. No signing, no push.
