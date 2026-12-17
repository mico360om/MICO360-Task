# MICO AI explains the system's rules (design, 17 Dec 2026)

## What the owner asked for
People should be able to ask MICO AI why the system behaves the way it does — rules, workflows,
settings, permissions, business logic — and get a clear answer based on the real rules and the real
settings. MICO AI must check who is asking first, never reveal more than that person may see, and never guess.

## Owner's answers
- Cover all four kinds of question:
  1. What can I do, and why not ("Why can't I delete ACME-12?", "Who can approve this?")
  2. Why did this happen ("Why did I get this email/SMS/reminder?", "Why was this task created?", "Why is it overdue?")
  3. Why does it show this ("Why is this project red?", "Why isn't my task on the Board?", "Why is this first in My Priorities?")
  4. How do settings work ("What do quiet hours do?", "How do automatic rules work?")
- Limits: own level only. A person hears only the rules for their own role and about items they can see.
  Anything above that: "That's managed by your administrators", with names. Setting values only for people who can change them.
- Who to ask, named by topic: project things → that project's manager(s); company-wide or system
  settings → the person's company administrators / Managers.

## Approaches considered
- **A. Rule guide + live "why" checks (chosen).** A written rule guide inside the code, each rule
  marked with who may read it; plus new lookups that ask the real permission/setting code about a
  specific item for this person. Answers come from the same code that enforces the rules, so they
  can't disagree with what the screen does.
- B. Rule guide only. Cheaper, but it can only speak in general terms — it can't say why *this*
  task can't be deleted by *this* person. Doesn't meet "based on actual configuration".
- C. Hand MICO AI the Learning Hub lessons. Written for teaching, not exact enough, and not marked by access level.

## How it works
1. **Rule guide** (`mico-ai/rules/`): short plain-English entries, one per rule (task delete rule,
   who can edit/move/merge, approvals, recurring tasks, automatic rules, notifications and quiet
   hours, project health, My Priorities ranking, Board columns, meeting co-editing, rooms and
   bookings, client view, multi-company, Manager role, …). Each entry says: who may read it
   (everyone / project manager / Manager / administrator), and which code it describes. English and Arabic.
   Tests tie entries to the code they describe (same constants, same role lists), so a rule change
   that forgets its entry fails the tests.
2. **New MICO AI lookups**
   - `explain_rule` — finds rule entries by topic, filtered to what this person may read.
   - `my_access` — this person's role(s), companies, and their role on each project they can see.
   - `why_task` — for one task they can see: can I edit / move / delete / complete / approve it,
     and the real reason for each "no" (from the same checks the server uses); why it's overdue;
     where it came from (repeat, automatic rule, template, MOM, import); why it is or isn't on the Board.
   - `why_notified` — for one of *their own* notifications/emails/SMS: which event, which rule or
     setting sent it, which channel, and how to change it (their own settings, or who to ask).
   - `why_project_health` — for a project they can see: the health reasons and the weights as the
     health code computes them.
   - `setting_explained` — what a setting does; the actual value only if this person can change it.
   - `who_to_ask` — the named project managers or company administrators/Managers for a topic.
3. **Rules for MICO AI** (added to its instructions): answer rule questions only from these lookups;
   if a lookup says "not allowed for you", say it's managed by others and name them; if nothing
   covers the question, say so plainly — never guess.
4. **The access check is in the server, not in the AI.** Every lookup checks the person's role and
   item access before it returns anything, so a cleverly worded question can't get past it.
5. Answers link to the place the person can act (their My settings page, the task) when they have access to it.

## Not included
- No changes to the rules themselves; MICO AI only explains them.
- No client/guest access change (MICO AI stays staff-only, as today).
- No real AI calls in tests.

## Testing
- Unit tests per lookup and per role (employee, project manager, Manager, administrator), including
  "must not reveal" cases (e.g. an employee asking about the SMS gateway or another person's notification).
- Drift tests between rule entries and the code.
- Browser check script with a stand-in AI that replays lookups, English and Arabic.
- Ships as a website-only release (1.44.0).
