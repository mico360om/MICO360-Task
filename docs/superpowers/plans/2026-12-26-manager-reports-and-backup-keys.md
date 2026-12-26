# Manager reports + hosting settings in locked backups: plan

Spec: docs/superpowers/specs/2026-12-26-manager-reports-and-backup-keys-design.md (approved 26 Dec 2026). Run inline, one fresh review at the end.

Global constraints: a Manager acts only on `company:<id>` scopes of their ACTIVE companies; approving, "All companies", templates, distribution list and automation stay administrators'. Settings go only into locked copies; BACKUP_ENCRYPTION_KEY never does; values never reach a page, log or audit row; a restore never changes hosting settings. Migrations additive only.

1. Migration `20270103000000_manager_reports_backup_settings`: management_reports.approvalAskedAt/approvalAskedById, backup_runs.settingsCount (all nullable).
2. management-service: `leads(ctx, scopeKey)`; build/overview/edit/regenerate/preview/send/list/versions for a leader; `askApproval` (one per version); approval tells whoever asked. access() returns `manages: [{id,name}]`.
3. Routes: the admin class stays; each opened one in COMPANY_MANAGER_OPEN; `POST /management-reports/:id/ask-approval`.
4. Website: menu, status panel, report page and dialogs for a Manager. Links to single monthly reports only where they can be opened.
5. backup-archive: entry `hosting-settings.env` (locked copies only), checked by checksum; service, page badge, restore tool `--settings-into <new file>`; docs/BACKUPS.md.
6. Arabic, changelog, course/AI wording that says "only administrators". Battery on both databases, screens at 4 widths in 2 languages, rehearsal from v1.57.0.

Review focus: a Manager of two companies with one picked; someone who lost the role after asking; "All companies" by hand-made request; a setting with quotes or line breaks; an older copy without settings; unlocked copy with secrets present.
