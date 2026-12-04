-- 1.29 room details (owner, 4 Dec 2026): a room's seating style, its floor plan picture and up to 6 photos (the first is
-- its cover). New columns are nullable and the new table starts empty: nothing to backfill (STATEMENT-binlog safe).

-- AlterTable
ALTER TABLE `rooms` ADD COLUMN `floorPlanUrl` VARCHAR(500) NULL,
    ADD COLUMN `seatingStyle` VARCHAR(16) NULL;

-- CreateTable
CREATE TABLE `room_photos` (
    `id` VARCHAR(191) NOT NULL,
    `roomId` VARCHAR(191) NOT NULL,
    `url` VARCHAR(500) NOT NULL,
    `alt` VARCHAR(200) NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `room_photos_roomId_position_idx`(`roomId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `room_photos` ADD CONSTRAINT `room_photos_roomId_fkey` FOREIGN KEY (`roomId`) REFERENCES `rooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

