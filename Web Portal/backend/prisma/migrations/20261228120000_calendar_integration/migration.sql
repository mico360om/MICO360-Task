-- Calendar integration (owner, 18 Dec 2026, docs/superpowers/specs/2026-12-18-calendar-integration-design.md): additive only.
-- calendar_events: important events of a project or a whole company; calendar_links: each person's pasted Google /
-- Outlook calendar links (the address encrypted); calendar_link_events: the events read from them (that person's alone).
-- CreateTable
CREATE TABLE `calendar_events` (
    `id` VARCHAR(191) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `kind` ENUM('EVENT', 'DEADLINE', 'SITE_VISIT', 'AUDIT', 'OTHER') NOT NULL DEFAULT 'EVENT',
    `allDay` BOOLEAN NOT NULL DEFAULT true,
    `startAt` DATETIME(3) NOT NULL,
    `endAt` DATETIME(3) NOT NULL,
    `location` VARCHAR(200) NULL,
    `notes` TEXT NULL,
    `projectId` VARCHAR(191) NULL,
    `companyId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `updatedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `calendar_events_projectId_startAt_idx`(`projectId`, `startAt`),
    INDEX `calendar_events_companyId_startAt_idx`(`companyId`, `startAt`),
    INDEX `calendar_events_startAt_idx`(`startAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `calendar_links` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `color` VARCHAR(9) NOT NULL,
    `urlEnc` TEXT NOT NULL,
    `urlHint` VARCHAR(120) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'new',
    `problem` VARCHAR(32) NULL,
    `lastTriedAt` DATETIME(3) NULL,
    `lastOkAt` DATETIME(3) NULL,
    `eventCount` INTEGER NOT NULL DEFAULT 0,
    `failures` INTEGER NOT NULL DEFAULT 0,
    `nextTryAt` DATETIME(3) NULL,
    `readingUntil` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `calendar_links_userId_idx`(`userId`),
    INDEX `calendar_links_lastTriedAt_idx`(`lastTriedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `calendar_link_events` (
    `id` VARCHAR(191) NOT NULL,
    `linkId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `uid` VARCHAR(191) NOT NULL,
    `title` VARCHAR(300) NOT NULL,
    `location` VARCHAR(300) NULL,
    `allDay` BOOLEAN NOT NULL DEFAULT false,
    `startAt` DATETIME(3) NOT NULL,
    `endAt` DATETIME(3) NOT NULL,

    INDEX `calendar_link_events_userId_startAt_idx`(`userId`, `startAt`),
    INDEX `calendar_link_events_linkId_idx`(`linkId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `calendar_events` ADD CONSTRAINT `calendar_events_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `calendar_events` ADD CONSTRAINT `calendar_events_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `calendar_links` ADD CONSTRAINT `calendar_links_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `calendar_link_events` ADD CONSTRAINT `calendar_link_events_linkId_fkey` FOREIGN KEY (`linkId`) REFERENCES `calendar_links`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

