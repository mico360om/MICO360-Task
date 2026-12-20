-- Birthdays (owner, 20 Dec 2026, Plans/birthday-notifications/design.md): additive only.
-- Three nullable numbers (day and month, the year optional — never a date, so no time zone can move the day), the
-- person's "Let colleagues know about my birthday" switch (on by default) and an index for the daily check, in ONE
-- ALTER TABLE: no existing value changes, and v1.47.1's code keeps working on the migrated database (rollback).
-- AlterTable
ALTER TABLE `users` ADD COLUMN `birthMonth` TINYINT NULL,
    ADD COLUMN `birthDay` TINYINT NULL,
    ADD COLUMN `birthYear` SMALLINT NULL,
    ADD COLUMN `birthdayShared` BOOLEAN NOT NULL DEFAULT true,
    ADD INDEX `users_birthMonth_birthDay_idx`(`birthMonth`, `birthDay`);

-- One greeting a year per person (claimed before it is sent).
-- CreateTable
CREATE TABLE `birthday_greetings` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `year` SMALLINT NOT NULL,
    `day` CHAR(10) NOT NULL,
    `sentAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `toldCount` INTEGER NOT NULL DEFAULT 0,

    INDEX `birthday_greetings_year_idx`(`year`),
    UNIQUE INDEX `birthday_greetings_userId_year_key`(`userId`, `year`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `birthday_greetings` ADD CONSTRAINT `birthday_greetings_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
