# Door screen templates — design (4 Dec 2026)

## Why
The owner wants door tablets to look professional and to fit different rooms and buildings: at least 10
genuinely different layouts (not colour swaps) in the MICO360 brand. Admins preview and choose them in
Settings, for all rooms at once or room by room. Choices must survive updates.

## Owner decisions (4 Dec)
- Today's work ships first as 1.30.0; templates come next as 1.31.0.
- **Built once, on the website.** The Room Display App (Android) keeps its pairing and admin unlock, but shows
  the website's door page inside the app (WebView with the tablet's own door token). New templates and
  changes then reach tablets without a new APK. One last signed APK is needed for this switch.
- Reference picture: the owner's "Available / Today's schedule / Book this room / Start meeting" layout
  becomes one of the templates ("Split").

## What every template shows
Room name, building, seats; the clock and date; a clear **Available / Occupied** state (colour *and* word,
never colour alone; "Starting soon" when in the check-in window); the current meeting (title or "Booked"
when private, organizer, company logo, time range, time left); upcoming bookings with times; the door actions
(Book now with only the lengths that fit, Check in, Extend, End now) and the PIN / "Who are you?" steps;
offline / reconnecting state. Private bookings stay hidden in every template.

## The 11 templates
Each is its own layout component, sharing one data hook and one actions module (so behaviour is identical and
only the arrangement differs). Each has a landscape and a portrait arrangement.

| # | Name | Layout idea |
|---|---|---|
| 1 | **Classic** (default; today's 1.30 design) | Big status card left with meeting + buttons; Today list right |
| 2 | **Split** (owner's reference) | Light status card with room-layout drawing + facilities icons; schedule card with day bar; full-width "Book this room" bar with 15/30/60 + Start meeting; footer Connected · Powered by MICO360 Tasks |
| 3 | **Full colour** | Whole screen in the status colour, one giant word (AVAILABLE / OCCUPIED), meeting line and time left underneath, buttons along the bottom edge — readable from across the corridor |
| 4 | **Timeline** | Status strip on top; a full-width, tall day timeline (7 AM–8 PM) with every booking drawn as a labelled block and a now-line; actions row below |
| 5 | **Agenda** | Narrow status column left; the rest is a large list of today's bookings (time, title, organizer, logo), current one highlighted |
| 6 | **Executive** | Dark charcoal background, brand red accents, large light type, gold-free premium look; current/next meeting as two stacked panels |
| 7 | **Clock** | A huge clock with a status ring around it (green/red arc showing time left in the meeting or until the next one); meeting and next booking either side |
| 8 | **Cards** | Status header band; the next three bookings as three large cards side by side (portrait: stacked) |
| 9 | **Photo** | The room's cover photo as the background, darkened, with a frosted panel for status, meeting and buttons; falls back to the room-layout drawing when there is no photo |
| 10 | **Info board** | Status plus room facts: layout drawing / floor plan, seats, seating style, equipment icons, floor; compact schedule; good for rooms people don't know |
| 11 | **Ribbon** | A tall coloured status ribbon down the left edge with the state written vertically; meeting details and next bookings in a clean white area; actions on the right |

All use the brand fonts and tokens (warm greys, MICO360 red, green for Available), the MICO360 logo and the
booker's company logo, 44px+ touch targets (64px for main buttons), and big type read from 2–3 m.
Sizes: 7"–13" tablets and browsers, landscape and portrait; text and blocks scale with the screen
(container units), never scroll the whole screen, long titles end with "…".

## Choosing a template
- **Settings → Door screens** (admins): a gallery of all templates with live previews (real room data or a
  sample), landscape/portrait toggle; "Use for all rooms" sets the site default.
- Below the gallery: a table of rooms (building, room, template) where each room can follow the default or have
  its own; the room's Edit dialog shows the same choice; "Preview" (Manage rooms) shows the chosen template.
- Data: a site setting `doorTemplateDefault` (default `classic`) and `rooms.doorTemplate` (null = follow the
  default), stored in the database, so updates never reset them. An unknown name (e.g. a template removed
  later) falls back to Classic.
- Changing a template updates paired screens within seconds through the existing door live channel (the screen
  re-fetches); booking changes update as today.

## Android app change
The app keeps: pairing (code/QR), admin code unlock, keep-awake, kiosk behaviour. After pairing it opens the
website's door page in a WebView, handing over its door token (not in the URL; posted into the page), with
auto-reconnect and an offline notice when the site can't be reached. The native door screen is removed.

## Not in scope
Custom template builder, per-company colours beyond logos, weekly views.

## Left to the builder
Exact spacing and type scale per template within the brand tokens; how the WebView receives the token safely.
