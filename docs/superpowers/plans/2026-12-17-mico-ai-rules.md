# Plan: MICO AI explains the system's rules (17 Dec 2026)

Spec: `docs/superpowers/specs/2026-12-17-mico-ai-rules-design.md` (owner-approved). Website-only (1.44.0).

## Shape
All new server code in `Web Portal/backend/src/modules/mico-ai/rules/`:

| File | What |
|---|---|
| `rule-guide.ts` | The rule guide: one entry per rule (id, title, keywords, audience, English + Arabic, the code it describes). Text built from the real constants (delete words, notification defaults, health thresholds, priority order …). |
| `rule-access.ts` | The asker's level (administrator / company Manager / runs a project / everyone) from the real role helpers (`auth/company-manager.ts`), and `mayRead(audience, level)`. |
| `rules-port.ts` | What the lookups read (interface). Every method is a call into the app's own rule code. |
| `prisma-rules-port.ts` | The port on the database + the real services: `projectAccess.canViewTask`, `projectAuthz.canManageProject` (delete / approve / Super Urgent / move / merge), `notifyWiring.personPolicy` + `decideDelivery`, `projectHealth.detail`, `dashboardPriorities.get`, rule runs, company leads. |
| `rule-tools.ts` | The seven lookups: `explain_rule`, `my_access`, `why_task`, `why_notified`, `why_project_health`, `setting_explained`, `who_to_ask` (zod args, short catalogue lines, rows + details for the model). |

Wiring: `createMicoAiTools({ …, rules })` adds the lookups to the catalogue and `run`; their results are never reused across questions (like report figures — access may change). `systemPrompt` gets three lines (rule questions only from these lookups; "notForYou" → managed by the named people; nothing covers it → say so). PROMPT_BUDGET lowered so system + budget still fit MICO360 AI's 32,000 characters (Arabic line included in the size test). The viewer carries the asker's language so a rule's text comes back in it.

## Access (server, never the AI)
- Level: `admin` (ADMIN) > `manager` (company Manager role, own companies) > `project_manager` (runs at least one project they can see) > `everyone`.
- explain_rule returns only entries at or below the level; higher matches come back as `notForYou` with who manages them (company administrators / Managers by name).
- why_task: only a task the person can open (`canViewTask`); every "no" gives the server's own words.
- why_notified: only the person's own notice / SMS / email.
- why_project_health: only a project they can see.
- setting_explained: what it does for everyone allowed to read the entry; the value only to those who can change it (personal settings: themselves; company settings: administrators, notification/SMS/AI: administrators only).
- who_to_ask: project topics → that project's owner / manager / MANAGER members (project must be visible); company topics → the asker's companies' administrators and Managers.

## TDD order
1. rule-access tests (levels per role) → code.
2. rule-guide drift tests (texts contain the real constants; role lists; every entry has Arabic; audiences valid) → guide.
3. rule-tools unit tests with a memory port, per role (employee, project manager, Manager, administrator) incl. must-NOT-reveal: SMS gateway setup, AI settings, another person's notification, a task/project they can't see, admin-only automatic rule details, a Manager asking about another company → tools.
4. loop/prompt: prompt-size test with Arabic, rule lines present only with rule tools.
5. prisma port DB integration test (MariaDB 11.8.9 + MySQL 8).
6. Server wiring; e2e browser script with a stand-in AI replaying lookups (English + Arabic, each role); screenshots.
7. CHANGELOG [Unreleased].
