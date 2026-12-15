# Automatic rules — more options (16 Dec 2026)

Owner request: "Improve, give some more options." Builds on 2026-12-15-automatic-rules-design.md. Only options that map
onto features and permissions the app already has; every option respects a company Manager's scope (own companies'
projects, people and custom fields).

## What was added

**When** (trigger): reopened (Done → not Done), start date comes (catch-up 2 days), no update for N days (last change =
newest of the task's own update time and its newest history line; once per "quiet spell"), checklist all ticked (only
when a change ticks the last item), approval step (sent for approval / approved, also on finishing / sent back),
waiting N days for approval (once per request), file added, someone @mentioned (not the author), custom field changes
(by field name; any value or a named one), moved to another project (the new project's rules), and **on a schedule**
(every day / week on a weekday / month on a day, at HH:MM company time) acting on each open task that matches "Only if"
— up to 200 per run, earliest due first, once per task per day it is due, no catch-up of earlier days.

**Only if**: status, due date (none / set / passed / within N days), nobody assigned, words in title or description,
custom field (is / contains / more than / less than / empty / filled in; up to 5), leave out tags (always applies), and
match ALL or ANY.

**Do** (up to 8): set due / start date (+/- N days from today, start or due; working days with the company calendar),
take someone (or everyone) off, give it to someone else instead, assign people in turn (round robin, the last person
kept on the rule, chosen under a row lock), remove a tag, set a custom field, add checklist items (to a named checklist,
made if missing), create a follow-up task (title with placeholders, same or another project of the company, same
people / nobody / a person, due in N days), make it need approval, email the task's external contacts (only when email
is set up; no app link), archive (Done tasks only; reversible). Rules never delete.

**Delay**: 1 minute to 7 days, event rules only. One waiting run per rule and task (the first stands); a job every
minute (lock `automatic-rules-delayed`) runs those due: if the rule is off, gone, or the task no longer matches, the run
is recorded as "Cancelled after waiting X: <reason>".

**Page**: rule form in a window (bottom sheet under 640px) with WHEN / ONLY IF / DO blocks, rows added from menus, the
rule read back as a sentence (shared file `rule-sentence.ts`, copied word for word to the web app, drift test), Ctrl+S
saves. Ready-made rules gallery, Duplicate (copy, switched off), order arrows (`POST /automation-rules/order`), 7/30-day
run counts, run history filters (result, words, dates) and Excel export (`GET /automation-rules/:id/runs/export.xlsx`).

## Not done (and why)

- **SMS / WhatsApp action**: SMS and WhatsApp have a fixed list of alert kinds with admin and per-person switches on
  their own settings pages (being changed by other work). A rule that raises the priority to Super Urgent already sets
  off the Super Urgent alert by SMS/WhatsApp to the assignees, respecting their choices and quiet hours.
- **Company condition**: every rule already belongs to one company.
- **Meeting triggers** (minutes approved, action item created): rules act on tasks; a meeting action item is a task,
  so "A task is created" already covers it.

## Storage

Migration `20261223110000_automatic_rules_more` (additive): `automation_rules.position`, `.delayMinutes`, `.state`
(JSON; round robin), table `automation_rule_delays` (ruleId, taskId, actorId, runAt; PK ruleId+taskId, index runAt,
cascade). Runs kept per rule: 1,000 (trimmed every 25th run); 200 shown.

## Safety

Unchanged: a rule's own changes start no rule, actions run through the app's services (history, notices, search,
boards), failures go to the Error log in plain words, a save is never held up. The time sweep now runs every 15
minutes (was hourly) so schedules run near their time; both jobs hold their own lock.
