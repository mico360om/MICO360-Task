-- Offline app (11 Dec 2026): a client-made id on what the installed app creates offline (a retried send finds the
-- row it already made), a version on meeting notes and action items (optimistic concurrency, as tasks have),
-- the moment an offline change reached the server (task_activity.sentAt) and a per-key expiry for idempotency keys.
-- All columns are nullable or defaulted, so existing rows need nothing. Runs on MySQL 8 and MariaDB 11.8.

ALTER TABLE `tasks` ADD COLUMN `clientId` VARCHAR(40) NULL;
CREATE UNIQUE INDEX `tasks_createdById_clientId_key` ON `tasks`(`createdById`, `clientId`);

ALTER TABLE `task_comments` ADD COLUMN `clientId` VARCHAR(40) NULL;
CREATE UNIQUE INDEX `task_comments_userId_clientId_key` ON `task_comments`(`userId`, `clientId`);

ALTER TABLE `task_checklists` ADD COLUMN `clientId` VARCHAR(40) NULL;
CREATE UNIQUE INDEX `task_checklists_taskId_clientId_key` ON `task_checklists`(`taskId`, `clientId`);

ALTER TABLE `meeting_notes`
  ADD COLUMN `clientId` VARCHAR(40) NULL,
  ADD COLUMN `version` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);
UPDATE `meeting_notes` SET `updatedAt` = COALESCE(`editedAt`, `createdAt`);
CREATE UNIQUE INDEX `meeting_notes_authorId_clientId_key` ON `meeting_notes`(`authorId`, `clientId`);

ALTER TABLE `action_items`
  ADD COLUMN `clientId` VARCHAR(40) NULL,
  ADD COLUMN `version` INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX `action_items_createdById_clientId_key` ON `action_items`(`createdById`, `clientId`);

ALTER TABLE `task_activity` ADD COLUMN `sentAt` DATETIME(3) NULL;

ALTER TABLE `idempotency_keys` ADD COLUMN `expiresAt` DATETIME(3) NULL;
