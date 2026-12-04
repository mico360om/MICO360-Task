-- Door screen templates (design 4 Dec 2026): each room's own door screen template (null = follow the site default,
-- system_settings `rooms.doorTemplateDefault`, absent = Classic). A nullable column: nothing to backfill
-- (STATEMENT-binlog safe).

-- AlterTable
ALTER TABLE `rooms` ADD COLUMN `doorTemplate` VARCHAR(16) NULL;
