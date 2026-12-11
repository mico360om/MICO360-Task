-- SMS alerts for Super Urgent tasks (owner, approved 11 Dec 2026): the Super Urgent priority (above Urgent; the enum is
-- shared by five columns, so all five are widened), each person's mobile number and SMS switch, when a task became
-- Super Urgent, and the SMS outbox (one row per person per event; dedupeKey unique). MySQL 8 and MariaDB 11.8 alike.

-- AlterTable
ALTER TABLE `users` ADD COLUMN `smsPhone` VARCHAR(20) NULL,
    ADD COLUMN `smsUrgent` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `projects` MODIFY `priority` ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT', 'SUPER_URGENT') NOT NULL DEFAULT 'NORMAL';

-- AlterTable
ALTER TABLE `tasks` ADD COLUMN `superUrgentAt` DATETIME(3) NULL,
    ADD COLUMN `superUrgentById` VARCHAR(191) NULL,
    MODIFY `priority` ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT', 'SUPER_URGENT') NOT NULL DEFAULT 'NORMAL';

-- AlterTable
ALTER TABLE `action_items` MODIFY `priority` ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT', 'SUPER_URGENT') NOT NULL DEFAULT 'NORMAL';

-- AlterTable
ALTER TABLE `project_template_tasks` MODIFY `priority` ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT', 'SUPER_URGENT') NOT NULL DEFAULT 'NORMAL';

-- AlterTable
ALTER TABLE `task_templates` MODIFY `priority` ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT', 'SUPER_URGENT') NOT NULL DEFAULT 'NORMAL';

-- CreateTable
CREATE TABLE `sms_messages` (
    `id` VARCHAR(191) NOT NULL,
    `dedupeKey` VARCHAR(191) NOT NULL,
    `taskId` VARCHAR(191) NULL,
    `userId` VARCHAR(191) NULL,
    `kind` VARCHAR(16) NOT NULL,
    `beforeMinutes` INTEGER NULL,
    `dueDay` VARCHAR(10) NULL,
    `phone` VARCHAR(20) NOT NULL,
    `text` TEXT NOT NULL,
    `status` VARCHAR(12) NOT NULL,
    `reason` VARCHAR(300) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAttemptAt` DATETIME(3) NOT NULL,
    `heldUntil` DATETIME(3) NULL,
    `acceptedAt` DATETIME(3) NULL,
    `sentAt` DATETIME(3) NULL,
    `deliveredAt` DATETIME(3) NULL,
    `failedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `checkAfter` DATETIME(3) NULL,
    `gatewayState` VARCHAR(16) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sms_messages_dedupeKey_key`(`dedupeKey`),
    INDEX `sms_messages_status_nextAttemptAt_idx`(`status`, `nextAttemptAt`),
    INDEX `sms_messages_status_checkAfter_idx`(`status`, `checkAfter`),
    INDEX `sms_messages_taskId_userId_idx`(`taskId`, `userId`),
    INDEX `sms_messages_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `sms_messages_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

