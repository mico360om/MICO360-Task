-- Offline app (11 Dec 2026, Task 13): a file attached offline carries the id the installed app gave it (X-Client-Id), so a
-- repeated upload (its answer lost, its key expired) returns the file the first send made instead of a second one.
-- Nullable: existing rows need nothing. Runs on MySQL 8 and MariaDB 11.8.

ALTER TABLE `task_attachments` ADD COLUMN `clientId` VARCHAR(40) NULL;
CREATE UNIQUE INDEX `task_attachments_uploadedById_clientId_key` ON `task_attachments`(`uploadedById`, `clientId`);
