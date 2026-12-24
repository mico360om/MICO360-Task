-- Better AI (24 Dec 2026): usage by feature, "Was this helpful?" and the quality check. Three new tables only;
-- nothing existing is changed, and the version before this one never reads them.
CREATE TABLE `ai_feature_days` (
    `day` VARCHAR(10) NOT NULL,
    `feature` VARCHAR(40) NOT NULL,
    `model` VARCHAR(191) NOT NULL,
    `calls` INTEGER NOT NULL DEFAULT 0,
    `failures` INTEGER NOT NULL DEFAULT 0,
    `slow` INTEGER NOT NULL DEFAULT 0,
    `totalMs` BIGINT NOT NULL DEFAULT 0,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`day`, `feature`, `model`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ai_feedback` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `feature` VARCHAR(40) NOT NULL,
    `subjectId` VARCHAR(191) NOT NULL,
    `helpful` BOOLEAN NOT NULL,
    `reason` VARCHAR(20) NULL,
    `note` VARCHAR(500) NULL,
    `model` VARCHAR(191) NULL,
    `shared` BOOLEAN NOT NULL DEFAULT false,
    `question` TEXT NULL,
    `answer` MEDIUMTEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ai_feedback_subjectId_feature_userId_key`(`subjectId`, `feature`, `userId`),
    INDEX `ai_feedback_userId_idx`(`userId`),
    INDEX `ai_feedback_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ai_quality_runs` (
    `id` VARCHAR(191) NOT NULL,
    `startedById` VARCHAR(191) NULL,
    `status` VARCHAR(12) NOT NULL,
    `models` JSON NOT NULL,
    `results` JSON NOT NULL,
    `total` INTEGER NOT NULL,
    `done` INTEGER NOT NULL DEFAULT 0,
    `error` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `finishedAt` DATETIME(3) NULL,

    INDEX `ai_quality_runs_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `ai_feedback` ADD CONSTRAINT `ai_feedback_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `ai_quality_runs` ADD CONSTRAINT `ai_quality_runs_startedById_fkey` FOREIGN KEY (`startedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
