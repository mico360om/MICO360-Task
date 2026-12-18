# Calendar Integration — design (18 Dec 2026)

## Why
People should see everything that shapes their week in one place: tasks and meetings (already there) plus project
milestones and dates, room bookings, important events, and their own Google / Outlook events.

## Today
The Calendar page shows tasks (due/start), meetings, upcoming repeats, work blocks, reminders and company holidays, and
the calendar link already sends MICO360 items OUT to phone/Outlook calendars. Missing: the four parts below.

## Owner decisions
1. **Important events** — new. Added by **managers of each level**: project events by that project's managers
   (and Managers / admins); company-wide events by the company's admins and Managers. Everyone sees the events of
   projects and companies they belong to.
2. **Milestones + project dates** shown on the Calendar.
3. **Room bookings** shown on the Calendar.
4. **Google / Outlook events in** by **pasting a private calendar link** (iCal address) in My settings — no sign-in
   with Google/Microsoft, no app registration.

## Design
**1. Important events**
- Fields: title, kind (Event, Deadline, Site visit, Audit, Other — each its own colour/icon), all-day or start/end time,
  optional location and notes, scope = one project or the whole company.
- Add / edit / delete from the Calendar ("New event" next to New task, and by clicking an empty day for those allowed)
  and from the project dashboard. Changes recorded in the audit log; deleting asks first.
- Shown on Calendar (all views), the project dashboard's upcoming list, and the outgoing calendar link (phone/Outlook).
- No reminders or invitations in this version (my call — meetings already do that).

**2. Milestones + project dates**
- Each project milestone on its date; project start and end dates as small all-day markers. Only projects the person
  can see. Read-only on the Calendar (edited where they are today); clicking opens the project.

**3. Room bookings**
- The person's own room bookings (and those of meetings they're invited to — those already appear as the meeting, so
  no duplicate). Clicking opens the booking. Only their own; never other people's bookings.

**4. Google / Outlook events in**
- My settings → Calendar: "Show my Google / Outlook calendar" — paste the private iCal address (help text with steps
  for Google and Outlook). Up to 3 links per person, each with a name and colour; Test button; remove any time.
- The server reads each link about every 30 minutes (and on Refresh), keeps up to 6 months around today, read-only.
  Events show **only to that person** — never to others, never in the Team view, never in the outgoing link, never to
  MICO AI. The link is stored encrypted and never shown again in full (like other secrets); removing it deletes the
  copied events.
- Only https links; no internal network addresses; size and time limits; a broken link shows "couldn't refresh —
  check the link" in My settings, never an error page.
- Not used for finding free meeting times in this version (my call — could be added later).

**Show menu**: each layer can be turned on/off per person (Important events, Milestones & project dates, Room bookings,
My Google/Outlook) — on by default except external calendars, which are on once a link is added.

## Not changing
Tasks/meetings on the Calendar, the outgoing calendar link's existing items, holidays, Android app and extension
(website first).

## Tests (builder)
Permissions per role for events (incl. must-not-see other companies/projects), iCal parsing (all-day, time zones,
repeats/RRULE, cancelled, huge/broken files) with local stub files only — never a real Google/Outlook address; SSRF
guards; encryption of stored links; Show menu; EN/AR; DB on MariaDB + MySQL; e2e; main chunk stays under 450 KB.
Ships as a minor release, web-only.
