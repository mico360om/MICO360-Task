-- 1.34.1 (review 7 Dec 2026, row 60; owner 10 Dec 2026: "Exact count"): each person's AI requests per company-local
-- day were counted in the server's memory, so a restart gave everyone a fresh day (and two server processes counted
-- separately). They are counted here now: one row per person and day ('YYYY-MM-DD'), raised by one conditional
-- UPDATE (ai/prisma-ai-usage-store). A new, empty table: nothing to backfill (STATEMENT-binlog safe). Works on
-- MySQL 8 and MariaDB 11.8; the names are Prisma's, so `prisma migrate diff` shows no drift.

-- CreateTable
CREATE TABLE `ai_usage_days` (
    `userId` VARCHAR(191) NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `count` INTEGER NOT NULL DEFAULT 0,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ai_usage_days_day_idx`(`day`),
    PRIMARY KEY (`userId`, `day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ai_usage_days` ADD CONSTRAINT `ai_usage_days_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
