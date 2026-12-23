-- System Usage & Storage (23 Dec 2026): one row a day with what the site used (the growth chart). One new table
-- only; the version before this one never reads it.
CREATE TABLE `storage_usage_days` (
    `day` VARCHAR(10) NOT NULL,
    `filesBytes` BIGINT NOT NULL,
    `databaseBytes` BIGINT NOT NULL,
    `backupsBytes` BIGINT NOT NULL,
    `applicationBytes` BIGINT NOT NULL,
    `totalBytes` BIGINT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
