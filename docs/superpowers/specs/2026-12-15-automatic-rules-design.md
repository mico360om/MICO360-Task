# Automatic rules — design (15 Dec 2026)

Owner request: simple "when this happens, do that" rules, for example "when a task is marked Done, tell the
project manager" or "when a task is overdue 3 days, raise its priority". Rules are defined by administrators.

Calls marked **(my call)** were made by the developer and are for the owner to confirm or change.

## Who and where

- Only administrators create, edit, switch off and delete rules (routes: `requireRoles('ADMIN')`; company
  Managers are refused like every admin route). **(my call)**
- System Settings → Work → **Automatic rules** card → `/admin/settings/rules`.
- Each rule belongs to one company and covers all of that company's projects, or chosen projects of it. A project
  in two companies is covered by both companies' rules.
- At most 50 rules per company.

## A rule

| Part | Choices |
| --- | --- |
| **When** (one) | task created · task marked Done · task moved to a status (Backlog, To do, In progress, Blocked, Review, Done — the shared column stages) · task overdue by N days (calendar or working days) · task due in N days · someone assigned · someone taken off · comment added · priority changed (optionally: to a chosen priority) |
| **Only if** (optional, all must match) | priority is one of … · has a tag … · has a category (by name) … · assigned to one of … · created by one of … |
| **Do** (1–5, in order) | notify (project managers / assignees / creator / watchers / chosen people / all admins, optional message) · set priority · move to a status · add assignee · add watcher · add tag · add category (by name; skipped where the project has none) · add comment |

Messages and comments may use `{task}` (key · title), `{project}`, `{days}` (days overdue / until due),
`{rule}`.

## How it runs

- **Event rules** run after the task's save succeeded, from the existing task-service hooks in `server.ts`
  (created, moved, updated, assigned, unassigned, comment). They are started without being waited for, so a save
  is never slowed or broken; a failure goes to the Error log (server error, plain English, job
  `automatic-rules`).
- **Time rules** (overdue, due soon) run in a sweep every hour under the job lock `automatic-rules-sweep`
  (job_locks lease, like the other sweeps), in each company's time zone; working days use the company's working
  days and holidays (Notification & Scheduling).
- A time rule acts **once per task per due date** (table `automation_rule_fires`, unique rule+task+key): it
  catches up after a server stop, and moving the due date lets it act again. **(my call — "at most once per day"
  would repeat the same action every day while the task stays overdue.)**
- Skipped: tasks in archived or deleted projects, deleted tasks; done tasks for every trigger except
  "marked Done" / "moved to Done". Client accounts never get rule notices.
- **No loops:** while a rule's actions run (AsyncLocalStorage), no rule is started by them.
- Notices go through the normal notification service (bell, push, email per each person's settings, quiet
  hours, company notify policy; no SMS — the SMS kinds are a fixed list) as type `TASK_RULE`, which follows the **Status changes** notification kind.
  **(my call)** The person whose action started the rule is not told (they just did it). **(my call)**
- A person who can't open the task is never notified or added.

## Who did it

- Changes are made through the normal services with the rule's owner (the admin who last saved it; if that
  account is gone, any active admin) as the actor, inside a "rule" context. A Prisma layer
  (`lib/rule-marks`) stamps every task-history row (`meta.byRule`) and comment (`byRule` column) written in that
  context; the history and comment lists then show **Automatic rule: <name>** instead of the person.

## Safety and visibility

- On/off switch; "Last ran" and "Ran N times" on each rule.
- Run history per rule: the last 50 runs (task, what was done, result: Done / Partly done / Nothing to do /
  Failed).
- **Test on a task**: type a task number (e.g. ACME-12); the server answers whether the rule would match and what
  each action would do, changing nothing.
- Rule changes go to the audit log (module `automation`).
- The built-in overdue/blocked escalation (modules/notifications/escalation.ts, Notification & Scheduling) is
  unchanged.

## Data (migration `20261222000100_automatic_rules`, additive)

- `automation_rules` (id, companyId, name, enabled, trigger JSON, conditions JSON, actions JSON, projectIds JSON
  or null = all, createdById, updatedById, lastRunAt, runCount, timestamps).
- `automation_rule_runs` (id, ruleId, taskId, taskKey, result, summary, createdAt) — pruned to 50 per rule.
- `automation_rule_fires` (ruleId, taskId, fireKey, createdAt) unique (ruleId, taskId, fireKey).
- `task_comments.byRule` VARCHAR(120) NULL.

## API (all `admin` in route-classes)

`GET /automation-rules?companyId=` · `GET /automation-rules/options` · `POST /automation-rules` ·
`PATCH /automation-rules/:id` · `DELETE /automation-rules/:id` · `GET /automation-rules/:id/runs` ·
`POST /automation-rules/test` (body `{ rule: <the form as it stands, saved or not>, task: "ACME-12" }`), so a rule
can be tried before it is saved.

Development only: `RULES_SWEEP_EVERY_MS` runs the timed check more often (ignored in production; the e2e uses 15 s).

## Tests

Unit (definition, matching, time planning, engine with in-memory ports, routes), DB tests on MySQL 8 and
MariaDB 11.8 (store, fires dedupe, rule marks), frontend page tests, Playwright
`backend/e2e/automatic-rules-e2e.mjs` (create → trigger → notification + history; overdue sweep; no loop;
test preview; non-admin blocked; phone width).
