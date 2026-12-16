# MICO360 Room Display — releases

The door tablet app has its own version (it is not the website's version). Each release needs a new APK signed
with the Room Display key (`Android App/apk/room-display-release.keystore`, alias `roomdisplay`, made 5 Dec 2026).
Tablets with the signed 1.2.0 update in place (same key); tablets with a test (debug-key) build must uninstall it first.

## 1.3.0 (versionCode 4) — 16 Dec 2026

What's new:
- **Leave kiosk mode is safer.** The administrator's code is now checked only by the server the tablet is paired
  with (or task.mico360.com when it was never paired). Typing another server's address on the pairing screen no
  longer lets that server take the kiosk lock off.
- **No old page after the network comes back.** A tablet that started with no network used to keep loading its
  saved copy of the door page until it was restarted, even after a website update. It now loads the fresh page
  as soon as the network is back.
- **Dimming and waking use the server's clock.** If the tablet's own clock is a few minutes off, the screen no
  longer dims early or wakes late; the morning wake alarm is set by the same clock.
- **A pairing that can't be saved still works.** If the tablet can't store its pairing, the door is shown anyway
  with a clear message that it will need pairing again after a restart (before: no message, and the used-up code
  left the tablet on the pairing screen).
- The app carries the latest door information the website sends (the building's company, the booking's project,
  this screen's name when a room has several doors).

The website offers the signed file at `<site>/downloads/MICO360-Room-Display.apk` (Admin › Manage rooms → Door
screens shows a download link with the version once the file is there).

## 1.2.0 (versionCode 3) — 5 Dec 2026
Portrait and landscape, starts offline with the last schedule, screen on during the room's hours only.

## 1.1.0 (versionCode 2)
The door is the website's own door page shown inside the app (door templates).
