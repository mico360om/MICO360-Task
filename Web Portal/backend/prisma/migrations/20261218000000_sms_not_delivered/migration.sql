-- SMS alerts (owner, 12 Dec 2026): a Super Urgent SMS that wasn't delivered (it failed, or no delivery report came within
-- 10 minutes of the gateway taking it) tells the task's managers (bell) and emails the person, once per message. These
-- columns record when, how many managers were told, and when the email went. MySQL 8 and MariaDB 11.8 alike.

-- AlterTable
ALTER TABLE `sms_messages` ADD COLUMN `notDeliveredAt` DATETIME(3) NULL,
    ADD COLUMN `managersTold` INTEGER NULL,
    ADD COLUMN `emailSentAt` DATETIME(3) NULL;
