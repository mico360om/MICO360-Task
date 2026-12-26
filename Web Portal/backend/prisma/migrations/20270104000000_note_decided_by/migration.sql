-- Decisions list (27 Dec 2026, additive): who a meeting's decision was decided by — its portal users, or guests on the
-- meeting with the name and email they had then. Nothing is filled in for older decisions ("Written by …" until someone does).
-- Works on MySQL 8 and MariaDB, and can safely run twice (docs/MIGRATIONS.md).

-- CreateTable
CREATE TABLE IF NOT EXISTS `meeting_note_deciders` (
    `id` VARCHAR(191) NOT NULL,
    `noteId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `attendeeId` VARCHAR(191) NULL,
    `guestName` VARCHAR(191) NULL,
    `guestEmail` VARCHAR(191) NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `meeting_note_deciders_userId_idx`(`userId`),
    INDEX `meeting_note_deciders_guestEmail_idx`(`guestEmail`),
    UNIQUE INDEX `meeting_note_deciders_noteId_userId_key`(`noteId`, `userId`),
    UNIQUE INDEX `meeting_note_deciders_noteId_attendeeId_key`(`noteId`, `attendeeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
SET @sql := (SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `meeting_note_deciders` ADD CONSTRAINT `meeting_note_deciders_noteId_fkey` FOREIGN KEY (`noteId`) REFERENCES `meeting_notes`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
    'DO 0')
  FROM information_schema.table_constraints
  WHERE table_schema = DATABASE() AND table_name = 'meeting_note_deciders' AND constraint_name = 'meeting_note_deciders_noteId_fkey');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
