# Appreciation special day — design (short)

Owner request, 2 Dec 2026: "improve Appreciations — when someone gets Appreciations make sure they get a
complete one day special treatment".

## Owner decisions
- For the person appreciated, from the moment it is sent until midnight (company time):
  - **a gold star beside their own name and face** wherever the site shows them;
  - **their site celebrates**: a slim ribbon in the appreciation's colours on every page all day, and a short
    burst of confetti the first time they open the site that day.
- **Private**: only the appreciated person sees the star, ribbon and confetti — colleagues see nothing new.
- **No Congratulate** button (dropped by the owner).
- The existing pop-up and Dashboard banner stay as they are.

## Approaches
- **A. All in the website, from today's appreciations it already reads (chosen).** `useMyAppreciations().live`
  (GET /appreciations/me, already loaded on every page) says whether the signed-in person was appreciated
  today and with which theme. No server or database change.
- B. A server "special day" flag on the user — needed only if others had to see it; they don't. Rejected.

## Design
- `useSpecialDay()` (website): today's newest appreciation for the signed-in person (or none); its theme colours.
- **Star**: the person's own avatar/name, for the viewer only (top bar avatar, profile menu, and their own
  name in people lists, cards, comments, chat, meetings — wherever `Avatar`/name renders the viewer's own id)
  gets a small gold star with "Appreciated today" (hover text and screen-reader text).
- **Ribbon**: a 4 px gradient strip in the theme's colours along the bottom edge of the top bar, plus a small
  "★ Appreciated today" chip in the top bar that opens My appreciations. Drawn inside the top bar so nothing
  on the page moves when it appears (no layout shift).
- **Confetti**: once per device per day, the first page opened that day after the appreciation (a short
  canvas burst, ~2 s, in the theme colours); none with "reduce motion"; never over a dialog's focus.
- Ends by itself at midnight company time (the existing "today" rule of /appreciations/me).

## My calls (please check)
- Several appreciations in one day: the newest one's colours.
- Confetti once per device per day (not once in total), skipped with reduce-motion.
- The chip opens My appreciations; the ribbon can't be closed (it is slim).

## Tests
Hook (none / one / several / ended at midnight), star only on the viewer's own name, ribbon + chip, confetti
once per day and not with reduced motion, no layout shift (probe), screenshots desktop + phone.
