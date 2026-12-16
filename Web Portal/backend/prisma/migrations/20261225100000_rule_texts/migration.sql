-- Automatic rules "Send SMS / WhatsApp" (16 Dec 2026): each person's own switch for texts sent by automatic rules
-- (on by default; their SMS switch and number still apply). MySQL 8 and MariaDB 11.8 alike.

-- AlterTable
ALTER TABLE `users` ADD COLUMN `smsRule` BOOLEAN NOT NULL DEFAULT true;
