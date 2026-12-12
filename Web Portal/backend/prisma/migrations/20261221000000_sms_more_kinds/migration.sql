-- More SMS (owner, approved 12 Dec 2026): what a message that isn't about a task is about (refId) and the moment it was
-- planned for (refAt), and each person's own switch for the new kinds (on by default). MySQL 8 and MariaDB 11.8 alike.

-- AlterTable
ALTER TABLE `sms_messages` ADD COLUMN `refId` VARCHAR(191) NULL,
    ADD COLUMN `refAt` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `sms_messages_refId_userId_idx` ON `sms_messages`(`refId`, `userId`);

-- AlterTable
ALTER TABLE `users` ADD COLUMN `smsMeeting` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `smsApproval` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `smsUrgentOverdue` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `smsSystem` BOOLEAN NOT NULL DEFAULT true;
