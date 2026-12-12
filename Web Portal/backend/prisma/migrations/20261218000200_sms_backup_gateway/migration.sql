-- SMS alerts (owner, 12 Dec 2026): an optional backup gateway phone. Each message records the phone that sent it — MAIN or
-- BACKUP — so its delivery is checked with that gateway. MySQL 8 and MariaDB 11.8 alike.

-- AlterTable
ALTER TABLE `sms_messages` ADD COLUMN `gateway` VARCHAR(8) NULL;
