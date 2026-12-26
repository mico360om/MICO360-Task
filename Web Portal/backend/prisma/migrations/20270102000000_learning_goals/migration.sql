-- Learning goals and reminders (owner, 26 Dec 2026), additive: four new tables, nothing existing is touched.
-- Staff learning time per day and course, each person's own goal and reminder choices, and the milestones already told.
-- Works on MySQL 8 and MariaDB, and can safely run twice (docs/MIGRATIONS.md).

CREATE TABLE IF NOT EXISTS `learning_people` (
    `userId` VARCHAR(191) NOT NULL,
    `goalMinutes` INTEGER NULL,
    `goalOff` BOOLEAN NOT NULL DEFAULT false,
    `frequency` VARCHAR(8) NULL,
    `remindAt` VARCHAR(5) NULL,
    `wellDone` BOOLEAN NOT NULL DEFAULT true,
    `mutedCourses` JSON NULL,
    `lastBeatAt` DATETIME(3) NULL,
    `lastReminderDay` VARCHAR(10) NULL,
    `unanswered` INTEGER NOT NULL DEFAULT 0,
    `lastNoticeDay` VARCHAR(10) NULL,
    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `learning_days` (
    `userId` VARCHAR(191) NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `seconds` INTEGER NOT NULL DEFAULT 0,
    `goalMinutes` INTEGER NULL,
    INDEX `learning_days_day_idx`(`day`),
    PRIMARY KEY (`userId`, `day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `learning_course_days` (
    `userId` VARCHAR(191) NOT NULL,
    `courseId` VARCHAR(191) NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `seconds` INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (`userId`, `courseId`, `day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `learning_milestones` (
    `userId` VARCHAR(191) NOT NULL,
    `scope` VARCHAR(80) NOT NULL,
    `step` INTEGER NOT NULL,
    `state` VARCHAR(10) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`userId`, `scope`, `step`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
