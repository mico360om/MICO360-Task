# Learning goals and reminders — design

26 December 2026. Status: approved by the owner on 26 Dec 2026. Nothing is built.
Planned release: v1.57.0 (website only), after v1.56.3.

## What it is for

Help staff finish the courses they were given or started, a few minutes a day, without spamming them.

**Goals**
- A daily learning goal of 10, 15 or 20 minutes.
- Real learning time, counted per day.
- Reminders that know the person's progress and how long they have been away.
- Encouragement until the course is finished.
- Each person controls their own goal and reminders.

**Not included**
- Clients (they keep badges only).
- Reminders to staff who neither were assigned a course nor started one.
- SMS, leaderboards, points, or comparing people with each other.
- Changes to course content, due dates, completion rules or certificates.
- Changes to the Android app or the Chrome extension.

## Decided by the owner (26 December)

1. **Who:** staff with an unfinished course that was assigned to them or that they started.
   "Started" means they finished a lesson or learned for 5 minutes in total. Opening one lesson from a
   "Learn this feature" link does not count.
2. **Goal:** the administrator sets the default; each person can change it or turn it off.
3. **Who sees the minutes:** the person, and whoever can already see that person in Learning Hub reports.
4. **How often:** "Smart" by default; each person can change it.

## Approaches considered

| Approach | Good | Bad |
|---|---|---|
| **Smart: based on days away (chosen)** | Least spam; regular learners are left alone | No daily push |
| Every working day until the goal is met | Strongest push | Most notifications; people may switch them off |
| Weekly summary | Very quiet | The daily goal has little effect |

All three are built, because people can choose. Smart is the default. Everything uses the existing
notification system. A separate reminder system was rejected: it would ignore quiet hours and Pause.

## 1. Learning time

- Time counts while a lesson is open and visible on the screen, and:
  - a video is playing, or
  - for guides, documents and quizzes, the person did something in the last 3 minutes.
- The page reports every 30 seconds. The server decides how much to add, never more than the time that
  really passed since the last report. Two tabs or two devices at once count once.
- Time is stored per person, course and day, in the company time zone.
- Time without internet is not counted.
- Counting starts on the day of the release. Earlier time cannot be recovered.
- Re-reading a finished course counts as learning time.
- For a PDF lesson, time counts while the document is open on the page. On a phone the PDF opens in its own
  tab; there, up to the lesson's own length is counted when the person comes back.
- Clients' time is not recorded.

## 2. Daily goal

- Choices: 10, 15 or 20 minutes, or off. The default for the site is 10.
- My learning shows a "Today" card: "6 of 10 minutes", this week's days, the streak, and Continue.
- A **streak** is working days in a row on which the goal was met. Weekends and holidays never break it.
  Today does not break it until the day is over. Each day keeps the goal it had, so changing the goal
  never changes past days. No goal, no streak.
- The goal card is hidden when the person has no unfinished course, or turned the goal off.
- Goal off: reminders can still be on, and any learning that day counts as enough.

## 3. Reminders

| Choice | When it is sent |
|---|---|
| **Smart (default)** | After 2 working days without learning; then every 3 working days; after 3 reminders with no learning, once a week. Learning again starts it over. |
| Every working day | At the person's reminder time, if today's goal is not met |
| Weekly | First working day of the week: minutes last week, what is left, next lesson |
| Off | Never |

"Learning" here means at least 1 minute counted, or a lesson finished, that day.

**Reminder time:** 10:00 company time by default; each person can choose another.

**What it says:** the person's course, progress and next lesson, with a link straight to that lesson.
- "You are 60% through MICO360 Tasks User Training. Next: Kanban board, 3 minutes."
- "It has been 5 days. One 3-minute lesson gets you going again."

Several unfinished courses make one reminder: the one with the nearest due date, else the last one opened.

**Against spam**
- At most one learning notification a day, reminders and well-done messages together.
- None on days off, in quiet hours or during Pause: no bell, push or email. A missed reminder is not sent later.
- A well-done message earned in quiet hours or on a day off waits for the next working morning. It then
  takes that day's one place.
- None while a course is overdue: the existing overdue notices already cover it.
- None on a day when the goal is already met.
- None on a day when a "due soon" or "overdue" training notice goes to that person.
- It stops when the course is finished, withdrawn or archived, or the account is deactivated.
- One course can be muted ("Stop reminders for this course") without turning off the others.
- Each one is recorded before it is sent, so a restart never sends it twice.
- On release day nobody gets a burst: days away are counted from that day, and milestones already passed
  are recorded without a message.

## 4. Encouragement

- On the page: "Goal reached" when the day's goal is met. No notification for this.
- A notification at 25%, 50% and 75% of a course, and at streaks of 5, 10 and 20 days.
  Each course percentage is sent once ever, and only the highest when several are passed together.
- A course that must be reviewed or taken again gets reminders ("2 changed lessons to review"), but not the
  percentage messages again.
- Finishing the course keeps today's own finish page and certificate.
- If a reminder already went that day, the well-done message is dropped, not sent later.

## 5. Settings

**Each person** (Settings → Notifications → Learning reminders, also linked from the "Today" card):
goal, frequency, reminder time, well-done messages on or off, and bell / push / email.

**Administrator** (System Settings → Learning): the feature on or off, default goal, default frequency,
default time. These are for the whole site, not per company. Changing a default never changes a person's
own choice. Working days and quiet hours stay per company, as today.

**Channels:** a new row, "Learning goals and reminders", separate from "Training". So turning these off
never turns off due-date notices. Bell and push are on, email is off. Push needs the bell, as for every
notice. This row cannot be made "required", so Off always means off. If the chosen reminder time falls in the
person's quiet hours, the settings page says so and asks for another time.

## 6. Reports

Learning Hub reports get a separate "Learning time" section, for exactly the people each viewer already sees.
It has its own dates (when the learning happened) and one row per person: minutes, days learned, goal days and
last learned. The existing report and its date filter stay exactly as they are. Excel and PDF exports get the same section. The person sees their own on My learning.
The first screen says from which day time was counted.

## What stays the same

- Due-soon, overdue, manager and certificate notices: same rules, times and wording.
- Progress, lesson completion, quizzes, certificates and permissions.
- Existing data: the database change only adds new tables. Nothing is altered or removed.

## Risks

| Risk | What is done |
|---|---|
| More requests to the server while people learn | One small request every 30 seconds per open lesson, with a limit |
| People leave a lesson open to collect minutes | Only visible, active time counts; minutes never complete a lesson |
| Minutes seen as staff monitoring | Same viewers as today; the settings page tells the person who can see them |
| People on leave are reminded | They can use Pause; the site has no leave calendar |

## My calls, for the owner to check

1. On for everyone who qualifies from release day, at 10 minutes and Smart.
2. One site-wide default, not one per company.
3. Reminder time 10:00.
4. Milestones: 25/50/75%, and streaks of 5/10/20 days.
5. English and Arabic from the start.
6. "Started" needs one finished lesson or 5 minutes.
7. No learning reminders while a course is overdue.

## Testing

Rules tested by date (weekends, holidays, time zones, streaks, spam limits); time counting with two tabs;
both database types; an update rehearsal from the live version showing existing data and notices unchanged;
pictures at phone, tablet and desktop in English and Arabic; accessibility check; then all existing tests.
No real emails, texts or pushes are sent during testing.
