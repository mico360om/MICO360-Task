-- Arabic version, stage E (Dec 2026): a notice's title and body kept as catalog keys + values as well, so each reader
-- sees it in their own language. Older rows keep NULL and show their stored English. MySQL 8 and MariaDB 11.8 alike.

-- AlterTable
ALTER TABLE `notifications` ADD COLUMN `textKeys` JSON NULL;
