-- Complete your profile (21 Dec 2026): one row a person who has signed in. Additive: no existing table is changed, and
-- v1.48.1 runs on this database (it never reads the table).
-- CreateTable
CREATE TABLE `profile_setups` (
    `userId` VARCHAR(191) NOT NULL,
    `startedAt` DATETIME(3) NOT NULL,
    `guideShownAt` DATETIME(3) NULL,
    `lastReminderAt` DATETIME(3) NULL,
    `reminders` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `profile_setups` ADD CONSTRAINT `profile_setups_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Everyone who has ever signed in: their three days before the first reminder start now, and the window that opens by
-- itself counts as already shown, so existing people never get it. (Any sign of having been in: a recorded sign-in,
-- presence, the first-time tour, or a session from before sign-ins were recorded.) People with none of these — an
-- invitation not used yet — get no row: theirs starts with their first sign-in.
INSERT INTO `profile_setups` (`userId`, `startedAt`, `guideShownAt`)
SELECT u.`id`, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)
FROM `users` u
WHERE u.`lastLoginAt` IS NOT NULL
   OR u.`lastActiveAt` IS NOT NULL
   OR u.`tourDoneAt` IS NOT NULL
   OR EXISTS (SELECT 1 FROM `refresh_tokens` r WHERE r.`userId` = u.`id`);
