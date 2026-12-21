-- Birthday improvements (owner, 21 Dec 2026, Plans/birthday-notifications/improvements-dec21.md): additive only.
-- `companies.birthdayCirclePush` keeps its values and now decides who is told (on: the close circle only; off: the
-- whole company, by bell). Every new column has a default or is nullable and every other change is a new table, so
-- v1.48.1 keeps working on the migrated database (rollback). Nothing is sent by this migration.
-- AlterTable
ALTER TABLE `companies` ADD COLUMN `birthdayPhone` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `birthdayEmail` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `birthdayCard` BOOLEAN NOT NULL DEFAULT false;

-- A department's own choice (NULL: it follows the company).
-- AlterTable
ALTER TABLE `departments` ADD COLUMN `birthdayCircle` BOOLEAN NULL;

-- "Prefers not to say" (an administrator marks it): off the missing list, never asked.
-- AlterTable
ALTER TABLE `users` ADD COLUMN `birthdayDeclined` BOOLEAN NOT NULL DEFAULT false;

-- A company's own greeting wordings (none: the built-in ones take turns).
-- CreateTable
CREATE TABLE `birthday_wordings` (
    `id` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NOT NULL,
    `titleEn` VARCHAR(80) NOT NULL DEFAULT '',
    `bodyEn` VARCHAR(300) NOT NULL DEFAULT '',
    `titleAr` VARCHAR(80) NOT NULL DEFAULT '',
    `bodyAr` VARCHAR(300) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `birthday_wordings_companyId_createdAt_idx`(`companyId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Who was told about a person's birthday that year, and how (one row per recipient; the person's own greeting too).
-- CreateTable
CREATE TABLE `birthday_notices` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `year` SMALLINT NOT NULL,
    `recipientId` VARCHAR(191) NOT NULL,
    `mark` VARCHAR(16) NULL,
    `bell` VARCHAR(8) NULL,
    `push` VARCHAR(8) NULL,
    `email` VARCHAR(8) NULL,
    `notificationId` VARCHAR(191) NULL,
    `sentAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `birthday_notices_recipientId_idx`(`recipientId`),
    INDEX `birthday_notices_sentAt_idx`(`sentAt`),
    UNIQUE INDEX `birthday_notices_userId_year_recipientId_key`(`userId`, `year`, `recipientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- "Ask for it": when a person was last asked for their birthday (one row a person, so two administrators pressing at
-- once can never ask twice in 7 days).
-- CreateTable
CREATE TABLE `birthday_asks` (
    `userId` VARCHAR(191) NOT NULL,
    `askedAt` DATETIME(3) NOT NULL,
    `askedById` VARCHAR(191) NULL,
    `times` INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `birthday_wordings` ADD CONSTRAINT `birthday_wordings_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `birthday_notices` ADD CONSTRAINT `birthday_notices_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `birthday_notices` ADD CONSTRAINT `birthday_notices_recipientId_fkey` FOREIGN KEY (`recipientId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `birthday_asks` ADD CONSTRAINT `birthday_asks_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
