# Task dependencies: warn before starting too early — design (18 Dec 2026)

## Why
Some tasks can only sensibly start after others are finished. The "Blocked by / Blocks" links already exist in the
task details panel but are information only — nothing tells people when they start something too early.

## Owner decisions
- **Warn only** (not a hard block): starting a task whose earlier tasks aren't finished shows a warning listing them;
  the person may continue. Continuing is recorded in the task's activity.
- Also: **"Waiting on N" badge** on cards/lists, **"Ready to start" notice** to assignees when the last earlier task
  finishes, and a **date warning** when a start date is set before an earlier task's due date.

## Definitions (my calls — correct me)
- **Start** = moving a task from Backlog / To Do into In Progress, Review or Done. Moving to Blocked is not a start.
- An earlier task counts as **finished** when it is Done or archived (as today: archived no longer blocks). One in the
  Recycle Bin doesn't block.
- Earlier tasks the person can't see are counted, never named: "1 earlier task you can't see — ask the project's
  manager" (uses the existing hidden-blockers code).

## Approach (one sensible way)
Check on the **server**, in the one place task status changes, so every path is covered: the Board, the task panel,
bulk changes, automatic rules, MICO AI and imports. A person's change without confirmation gets a "these earlier tasks
aren't finished" answer (409 with the list); the website shows the warning with **Start anyway** / **Cancel** and
re-sends with confirmation. Paths with nobody to ask (automatic rules, imports) go ahead and record it in activity.
Bulk changes show one warning listing the affected tasks before applying.
Rejected: a website-only warning — bulk, rules, AI and the extension would skip it and nothing would be recorded.

## What changes
- **Warning dialog** (Board drag, status pick in the panel, Mark done, bulk): lists the unfinished earlier tasks with
  key, title, status, assignee; "Start anyway" / "Cancel". Activity line: "Started before MICO-12, MICO-14 were finished".
- **Waiting badge**: "Waiting on 2" on board cards, My Tasks, project lists and tables while any earlier task is
  unfinished; tap/hover lists them. Not shown on Done tasks.
- **Ready to start notice**: when the last unfinished earlier task is finished (Done or archived), each assignee of the
  waiting task gets a notice (bell + their usual channels, following their notification settings; a new notification
  kind they can turn off). Not sent if the task already started.
- **Date warning**: in the task form, a start date before an earlier task's due date shows an inline warning
  ("MICO-12 is due 22 Dec, after this start date"); it doesn't stop saving.
- **MICO AI**: its rule guide (explain_rule / why_task) learns the new rule.
- Android app and extension: unchanged for now (website first), but the server answer must not break them — an old
  client that doesn't send confirmation gets the move done with an activity record (so nothing stops working).

## Not changing
Who can add/remove links, cross-project links, loop prevention, the rule itself is never a hard block.

## Tests (builder)
Server: start with/without unfinished blockers, confirmation, hidden blockers counted not named, archived/bin blockers,
all paths (board, bulk, rules, AI, import); notice once only; badge counts. Web: dialog, badge, date warning, EN/AR.
DB on MariaDB + MySQL; e2e. Ships as a minor release, web-only.
