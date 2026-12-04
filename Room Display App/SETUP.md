# MICO360 Room Display — setting up a door tablet

This is the app for the tablet on a meeting room's door. It shows whether the room is Free, Busy or Starting soon,
the meeting in it now, the rest of today, and the buttons the room has turned on (Book now, Check in, End now,
Extend). It is a separate app from MICO360 Tasks. Nobody signs in on it. It is paired to one room with a code.

**Since the door templates (4 Dec 2026) the door itself is the website's door page** (`<server>/door`), shown
inside the app. The door's look (its template) is chosen and changed on the website, so a new template reaches every
tablet straight away — no new app needed. The app keeps the pairing, the administrator's code, keep-awake, the
kiosk lock, start on boot and night dimming. **This needs ONE new signed APK** (1.1.0, versionCode 2 — the version with the website door);
after that, door changes come from the website.

**Before real tablets:** the app has to be built and **signed with the release key** first. The test APK
(`MICO360-Room-Display-test.apk`) is signed with a debug key and is only for the emulator and trials.

## What you need
- An Android tablet, Android 9 or newer (Android 12+ recommended), on the office Wi-Fi, plugged in to power.
- A computer with **adb** (Android platform-tools) and a USB cable, for the one-time lock (step 3).
- An administrator account on MICO360 Tasks.

## 1. Install the app
1. On the tablet: Settings → About tablet → tap **Build number** 7 times to turn on Developer options.
2. Settings → System → Developer options → turn on **USB debugging**. Connect the tablet to the computer and
   allow the computer on the tablet.
3. On the computer: `adb install MICO360-Room-Display.apk`

## 2. Pair it to a room
1. On the website: **Admin › Manage rooms** → the room → **Door screens** → **Add a door screen**. You get a
   code like `K7QM-2XPA`. It lasts 15 minutes.
2. Open **MICO360 Room Display** on the tablet. Leave **Server** as `https://task.mico360.com` (or type your
   own office server's address), type the code and tap **Pair this screen**.
3. The room appears. In Admin › Manage rooms → Door screens the screen now shows **Online**, with its battery
   and app version. If it is silent for 10 minutes, administrators get a bell.

To move the tablet to another room: in Admin › Manage rooms → Door screens make a **New code** for this screen,
then on the tablet hold your finger on the **top-left corner** (the MICO360 logo) for 3 seconds, type that code →
**Unpair**,
then pair again with a new code. To stop a lost tablet: turn its door screen off in Admin › Manage rooms.

## 3. Lock the tablet (recommended): kiosk "device owner" mode
Without this step the app stays on screen, keeps the screen on and hides the bars, but someone can still swipe
to get the Android buttons back. With it, the tablet is pinned to the app: no Home, no Back, no notifications,
and the app comes back after a restart.

Android only allows this on a tablet **with no Google or other accounts on it** — do it straight after a factory
reset, before adding any account (you can skip the Google sign-in during the tablet's setup).

1. Install the app (step 1) on the fresh tablet.
2. On the computer:
   ```
   adb shell dpm set-device-owner com.mico360.roomdisplay/expo.modules.kiosklock.DoorAdminReceiver
   ```
   It answers `Success: Device owner set to package ...`. (If it says there are accounts on the device, remove
   them in Settings → Accounts, or factory-reset and try again.)
3. Open the app. It pins itself. Pair it (step 2).
4. Unplug the cable. Turn **USB debugging** off.

**With an MDM** (Intune, Hexnode, Scalefusion, Google's Android Enterprise "dedicated device", etc.): set
`com.mico360.roomdisplay` as the single kiosk app (lock-task app) for the tablet's profile instead of step 2.

### Start on boot
The app opens by itself when the tablet starts. In device owner mode (above) this always works. On a tablet
**not** set up as device owner, Android 10+ only allows it once **Display over other apps** is allowed:
Settings → Apps → MICO360 Room Display → Display over other apps → On, or from the computer:
`adb shell appops set com.mico360.roomdisplay SYSTEM_ALERT_WINDOW allow`

### Screen at night
The screen dims outside the room's opening hours (set in the room's rules; a room without hours dims from
7 PM to 7 AM). A tap lights it up for a minute. The screen never switches fully off, so keep the tablet charging.

## Undo the lock
- **From the tablet (keeps the app):** on the door screen hold the top-left corner 3 seconds, type an administrator's
  code for this screen → **Unpair**. On the
  pairing screen get a new code from an administrator, type it and tap **Leave kiosk mode**. The app stops
  being the device owner and the tablet is a normal Android tablet again.
- **From the computer:** not possible — Android only lets `adb shell dpm remove-active-admin …` remove "test-only"
  apps, and this app isn't one. Use **Leave kiosk mode** above.
- **Last resort:** factory reset the tablet (Settings → System → Reset, or the power + volume-up recovery
  menu). This wipes it.
- **With an MDM:** remove the kiosk policy or the device in the MDM.

## When something is wrong
| The screen says | What to do |
|---|---|
| **Can't reach task.mico360.com. Trying again…** | The page could not be loaded (Wi-Fi or server down). The app tries again by itself (after 2, 4, 8 … seconds, at most every minute, at once when the Wi-Fi comes back) and shows the room when the site answers. **Try now** tries at once. Check the Wi-Fi. |
| **Reconnecting…** (on the room page) | The page is loaded but lost the server for a moment. It keeps showing the last known day; the buttons wait until it is back (nothing is booked while offline). |
| The room page looks stuck or old | Hold the top-left corner 3 seconds → **Reload the page** (no code needed). |
| Back on the pairing screen | The door screen was turned off or replaced in Admin › Manage rooms. Pair it again with a new code. |
| "That code didn't work" | Codes last 15 minutes and work once. Ask for a new one. |
| "That PIN didn't work here" | Everyone's room PIN starts as 1234; people choose their own on the website's Rooms page (Your room PIN). At the door they tap their name first — for a meeting, its organizer and invited people; for a booking made at the door, any staff member who may book the room (type to find your name). |
| "Too many wrong PINs" | Five wrong PINs lock that tablet's PIN pad for 5 minutes. |

## For developers: how the app shows the website's door
- After pairing, `src/screens/DoorWebScreen.tsx` opens `<server>/door` (the website's route for `DoorPage.tsx`) in
  `react-native-webview` (13.8.6, the version Expo 51 expects). The rules are plain TypeScript in
  `src/lib/door-web.ts` (tested in `door-web.test.ts`).
- **The token never goes in the address.** A script is injected into the page (before its own code, and again
  when it has loaded — on Android the "before" script can run late) that writes the token to
  `localStorage["mico360-door-token"]` (the website's `DOOR_TOKEN_KEY`), only when the page's origin is the paired
  server. If it ran late and the page had no token, it reloads the page once. The token stays in the Android
  keystore (expo-secure-store) as before.
- **The WebView never leaves the paired server**: every navigation must have the same scheme, host and port (or be
  `about:blank`); nothing is handed to other apps; no new windows. JavaScript and DOM storage on, file access off,
  mixed content never, media needs a tap, cache on, no third-party cookies, no geolocation.
- **postMessage contract (page → app):**
  `window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'mico-door:unpaired' }))` (the bare string
  `mico-door:unpaired` works too) means "this screen's token is gone — show the app's pairing screen". Only
  messages from the paired server count. The app then asks the server (GET /door/status with its token): turned
  off → pairing screen; still paired → the page is loaded again (token handed over again); unreachable → nothing
  yet. Today's website does not send it itself: the injected script sends it for the page whenever the page
  removes or replaces the token (what `DoorPage.tsx` does on `DOOR_UNPAIRED` / `door:unpaired`). The app also
  checks GET /door/status itself every minute (that also gives the room's hours for night dimming).
- The injected script also sets `window.MICO360_DOOR_APP = { version, platform: 'android' }`. The website's door
  page sends its heartbeat with `appVersion: "web"` today; a one-line website change can send this version instead.
- The app's own door screen (native layout, PIN/QR dialogs, live updates, heartbeat) was removed; the website's
  page does all of that now. `door-layout.ts` (the copy of the website's file) and its copy test went with it.

## For developers: a test APK
`npm ci`, then `npx expo prebuild --platform android --clean` and, in `android/`, `./gradlew :app:assembleRelease`
(the Expo template signs it with the debug key — emulator and trials only). Tests: `npm test` (plain-TypeScript parts)
and `npm run typecheck`. The release APK needs the release keystore, like the staff app (`Android App/RELEASE.md`).
