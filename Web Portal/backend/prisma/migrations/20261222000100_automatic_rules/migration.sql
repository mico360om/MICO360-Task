-- Automatic rules (15 Dec 2026): administrators' "when this happens, do that" rules for one company, what each did (the
-- last 50 runs per rule), which time rules already acted on a task for its due date, and the rule that wrote a comment.
-- Additive only. MySQL 8 and MariaDB 11.8 alike.

-- AlterTable
ALTER TABLE `task_comments` ADD COLUMN `byRule` VARCHAR(120) NULL;

-- CreateTable
CREATE TABLE `automation_rules` (
    `id` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `trigger` JSON NOT NULL,
    `conditions` JSON NOT NULL,
    `actions` JSON NOT NULL,
    `projectIds` JSON NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `updatedById` VARCHAR(191) NULL,
    `lastRunAt` DATETIME(3) NULL,
    `runCount` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `automation_rules_companyId_idx`(`companyId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `automation_rule_runs` (
    `id` VARCHAR(191) NOT NULL,
    `ruleId` VARCHAR(191) NOT NULL,
    `taskId` VARCHAR(191) NULL,
    `taskKey` VARCHAR(40) NULL,
    `result` VARCHAR(12) NOT NULL,
    `summary` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `automation_rule_runs_ruleId_createdAt_idx`(`ruleId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `automation_rule_fires` (
    `ruleId` VARCHAR(191) NOT NULL,
    `taskId` VARCHAR(191) NOT NULL,
    `fireKey` VARCHAR(40) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `automation_rule_fires_taskId_idx`(`taskId`),
    PRIMARY KEY (`ruleId`, `taskId`, `fireKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `automation_rule_runs` ADD CONSTRAINT `automation_rule_runs_ruleId_fkey` FOREIGN KEY (`ruleId`) REFERENCES `automation_rules`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `automation_rule_fires` ADD CONSTRAINT `automation_rule_fires_ruleId_fkey` FOREIGN KEY (`ruleId`) REFERENCES `automation_rules`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

