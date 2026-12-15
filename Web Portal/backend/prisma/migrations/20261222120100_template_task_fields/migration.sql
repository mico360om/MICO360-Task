-- Custom task fields (15 Dec 2026): a project template keeps the project's task fields: [{ name, type, options, currency, required, helpText, showOnCard, clientVisible }].
ALTER TABLE `project_templates` ADD COLUMN `taskFields` JSON NULL;
