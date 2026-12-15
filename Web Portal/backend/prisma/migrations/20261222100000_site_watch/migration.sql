-- Site-down alert (Dec 2026): the site check's last run. scripts/site-watchdog.mjs (the host's cron job, every 5 minutes)
-- writes one row (id 'main') after each check; System Settings → Site alerts shows it, and warns when none came for
-- 15 minutes. Additive: a new table only. MySQL 8 and MariaDB 11.8 alike.

-- CreateTable
CREATE TABLE `site_watch` (
    `id` VARCHAR(16) NOT NULL,
    `checkedAt` DATETIME(3) NOT NULL,
    `ok` BOOLEAN NOT NULL,
    `detail` VARCHAR(300) NULL,
    `failsInARow` INTEGER NOT NULL DEFAULT 0,
    `downSince` DATETIME(3) NULL,
    `lastAlertAt` DATETIME(3) NULL,
    `lastAlert` VARCHAR(16) NULL,
    `siteUrl` VARCHAR(300) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
