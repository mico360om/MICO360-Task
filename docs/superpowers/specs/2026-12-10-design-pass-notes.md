# Design pass — rules applied (10 Dec 2026)

Owner's request (10 Dec 2026): consistent layouts, typography, colours, spacing and navigation on every
screen; fully responsive on desktop, tablet and phone; no overlapping, cut or sideways-scrolling pages;
forms, tables, menus and buttons easy to use at every size; nothing taken away.

The brand stays as it is: the dark red brand colour, IBM Plex Sans + Archivo, light and dark themes, and
the colour tokens in `tailwind.config.js` / `src/index.css`. Every page stays full width
(`lib/page-layout.ts`, `mx-auto w-[95%]`); only reading columns (MICO AI, search results, legal pages,
the Client portal, the inspection form) keep a narrower measure.

## How it was checked

`D:/mico-release/audit-tools/design-audit.mjs` loads every route (public pages, the staff app as
administrator, employee and company Manager, the Client portal as a client, plus the task panel and the
New task / New project / New meeting / Book a room windows) at 360, 390, 768, 1024, 1280, 1440, 1920 and
2560 px, light and dark, and records: sideways page scroll (and what sticks out), elements cut by their
box, text over text, controls over controls, touch targets under 44 px on a touch screen, text fields
under 16 px on a phone, windows that don't fit and can't scroll, menus off screen, and axe serious and
critical problems (at 390 and 1440). `design-triage.mjs` groups the findings.

## Rules

1. **Page header.** Every list page uses `ui/PageHeader` (section / title, a one-line description from
   1280 px, actions on the right that wrap under the title when there isn't room). A System Settings
   page names its way back the same way everywhere: the "System Settings /" link before the title
   (Companies, Error log, KPI targets, Notification & Scheduling, Door screens) — no separate
   "← System Settings" line.
2. **Touch targets.** On a coarse pointer every button, link, tab, menu item, option, list box and
   `summary` is at least 44 × 44 px (it was 44 tall × 32 wide); every text field and note box is at
   least 44 px tall (it was 32); a label holding a tick box or radio button and its words is at least
   44 px tall. Lanes of fixed height in the calendar keep the 32 px floor (`data-touch-dense`, now also
   the month's "+N more"). With a mouse nothing changes.
3. **Text fields on phones.** Under 768 px every text field, list box, note box and rich-text box is
   written at 16 px, so a phone browser doesn't zoom the page in on focus (and leave it scrolled
   sideways). Line heights stay as they were, so no field grows.
4. **Tables.** A table that is wider than its box scrolls inside its own box, never the page. The box
   carries the shared `table-scroll` class: a soft shadow at the edge where more is hidden, gone once
   that end is reached (pure CSS, light and dark). Where a page already has a card view on phones
   (Users, Companies, Guests, Recycle Bin, the Management sections) it is kept. The Management page's
   KPI table now scrolls in its box at 1280 px instead of being cut at the page edge.
5. **Menu rail (768–1023 px).** Its links are a full 44 px wide (8 px sides; they were 43 px).
6. **Contrast.** Words reach 4.5:1 on their background: a private booking's block on the door screens
   is `#6F6360` (was `#B9AEA9`, 2.2:1 with white words); the Executive door template's "busy" accent
   is `#EC6B5E` on the charcoal panel (was 4.0:1).
7. **Names.** A button that shows only a picture has a name (the room's picture on Rooms:
   "<room>: photos and details").
8. **Boxes that must shrink.** A select inside a flex row gets `min-w-0 max-w-full` up its row, so a
   long option (a room's name) can't push it past a phone's edge (Door screens "Preview with").
9. **Truncation.** Words cut with an ellipsis keep the site-wide tooltip (`lib/truncation-tips.ts`:
   hover, keyboard focus, long press). The audit lists cut words without a `title`; these are covered
   by that tooltip and are not counted as faults.

## Browsers and devices checked

Chromium 153 (all widths, light and dark, all roles), Microsoft Edge 158, Firefox 159 and WebKit 26.6
(Safari's engine) at 390, 768 and 1440 px, plus Pixel 7 (Chromium), iPhone 15 and iPad (WebKit) with
their screen, user agent and touch. Every route: no sideways page scroll, nothing cut, no controls on
top of each other, no text fields under 16 px on phones.

## Left as they are (with the reason)

- The day timeline in Book a room draws a booking as wide as its time: a short booking on a phone can
  be narrower than 24 px (axe "target size" in Firefox at 390 px). The same booking is also in the
  list under the timeline, at full size.
- The Room Display's "Next 7 days" button on a phone-sized window: the door screen is made for a
  wall tablet and scales with the screen.

- Timeline bars and the calendar's chips are 28–38 px tall on a touch screen: they are lanes of fixed
  height (the day or row opens a bigger panel). Making them 44 px would show fewer items.
- The door-screen previews on System Settings → Door screens are scaled-down copies of the tablet
  screen; their buttons are small on purpose (a picture of the door, not the door).
