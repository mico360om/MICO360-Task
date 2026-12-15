-- Automatic rules, more options (16 Dec 2026): each rule's place in its company's list, an optional delay and what it
-- remembers between runs (round robin), and the runs put off by a delay. Additive: three new columns with defaults
-- and one new table; nothing existing changes. Runs on MySQL 8 and MariaDB 11.8.

-- AlterTable
ALTER TABLE `automation_rules` ADD COLUMN `position` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `delayMinutes` INTEGER NULL,
    ADD COLUMN `state` JSON NULL;

-- CreateTable
CREATE TABLE `automation_rule_delays` (
    `ruleId` VARCHAR(191) NOT NULL,
    `taskId` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `runAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `automation_rule_delays_runAt_idx`(`runAt`),
    PRIMARY KEY (`ruleId`, `taskId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `automation_rule_delays` ADD CONSTRAINT `automation_rule_delays_ruleId_fkey` FOREIGN KEY (`ruleId`) REFERENCES `automation_rules`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
