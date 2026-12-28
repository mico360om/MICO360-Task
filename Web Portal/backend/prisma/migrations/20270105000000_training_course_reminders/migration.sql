-- Learning Hub tracking (owner, 28 Dec 2026), additive: one new table, nothing existing is touched.
-- Each course reminder: sent by hand (kind MANUAL, at most one a day per person and course) or by the site (AUTO).
-- Works on MySQL 8 and MariaDB, and can safely run twice (docs/MIGRATIONS.md).

CREATE TABLE IF NOT EXISTS `training_course_reminders` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `courseId` VARCHAR(191) NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `state` VARCHAR(10) NOT NULL,
    `batchId` VARCHAR(40) NULL,
    `sentById` VARCHAR(191) NULL,
    `note` VARCHAR(600) NULL,
    `email` VARCHAR(12) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `training_course_reminders_userId_courseId_day_kind_key`(`userId`, `courseId`, `day`, `kind`),
    INDEX `training_course_reminders_batchId_idx`(`batchId`),
    INDEX `training_course_reminders_state_updatedAt_idx`(`state`, `updatedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
