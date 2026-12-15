-- Room AI (16 Dec 2026, docs/superpowers/specs/2026-12-16-room-ai-design.md): additive only.
-- room_bookings: the Book dialog's optional People; the one "Still need the room?" reminder and its "Keep it" answer.
-- room_insight_summaries: a month's room usage summary per scope; room_ai_marks: things done once (weekly list, monthly email).
-- AlterTable
ALTER TABLE `room_bookings` ADD COLUMN `noShowRemindedAt` DATETIME(3) NULL,
    ADD COLUMN `peopleCount` INTEGER NULL,
    ADD COLUMN `stillNeededAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `room_insight_summaries` (
    `id` VARCHAR(191) NOT NULL,
    `scopeKey` VARCHAR(191) NOT NULL,
    `month` VARCHAR(7) NOT NULL,
    `sentences` JSON NOT NULL,
    `source` VARCHAR(20) NOT NULL,
    `numbersHash` VARCHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `room_insight_summaries_scopeKey_month_key`(`scopeKey`, `month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `room_ai_marks` (
    `key` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

