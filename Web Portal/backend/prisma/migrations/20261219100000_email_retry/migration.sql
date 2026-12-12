-- Failed emails tried again (12 Dec 2026): tries, the next try, the sending claim and the rendered copy.
-- AlterTable
ALTER TABLE `email_log` ADD COLUMN `attempts` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `claimedAt` DATETIME(3) NULL,
    ADD COLUMN `nextAttemptAt` DATETIME(3) NULL,
    ADD COLUMN `payload` LONGTEXT NULL;

-- CreateIndex
CREATE INDEX `email_log_status_nextAttemptAt_idx` ON `email_log`(`status`, `nextAttemptAt`);

