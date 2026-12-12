-- Files on meetings (owner, 12 Dec 2026): drawings, site photos and documents on a meeting's notes. The table has
-- been there since the meetings module (unused until now); it gains what task files have:
--   clientId   the id the installed app gave a file attached offline (X-Client-Id): a repeated upload finds this row
--   storageKey indexed: a private file link finds the file's rows by its stored name (modules/files/file-access.ts)
-- Nullable / additive: existing rows (none in practice) need nothing. Runs on MySQL 8 and MariaDB 11.8.

ALTER TABLE `meeting_note_attachments` ADD COLUMN `clientId` VARCHAR(40) NULL;
CREATE UNIQUE INDEX `meeting_note_attachments_uploadedById_clientId_key` ON `meeting_note_attachments`(`uploadedById`, `clientId`);
CREATE INDEX `meeting_note_attachments_storageKey_idx` ON `meeting_note_attachments`(`storageKey`);
