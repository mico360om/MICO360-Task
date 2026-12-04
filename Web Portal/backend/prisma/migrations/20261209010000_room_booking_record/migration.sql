-- Owner, 4 Dec 2026: "make sure to maintain a complete room booking record with complete report".
-- 1) The record is kept for good: a booking no longer goes with its room or with a person (ON DELETE RESTRICT — rooms
--    are archived and people deactivated instead; the app never removes either while it has bookings), and a meeting
--    removed for good leaves its booking behind (ON DELETE SET NULL) instead of taking it with it.
-- 2) When a booking was cancelled, and by whom (null: by the system). Older cancelled bookings take the time they
--    were last changed as their cancel time (the best we know; who cancelled them stays unknown).
-- The same constraint names as before (Prisma's), so MySQL 8 and MariaDB 11.8 keep their indexes. The backfill is
-- one plain UPDATE of a column from another of the same row (STATEMENT-binlog safe).

-- DropForeignKey
ALTER TABLE `room_bookings` DROP FOREIGN KEY `room_bookings_roomId_fkey`;

-- DropForeignKey
ALTER TABLE `room_bookings` DROP FOREIGN KEY `room_bookings_meetingId_fkey`;

-- DropForeignKey
ALTER TABLE `room_bookings` DROP FOREIGN KEY `room_bookings_organizerId_fkey`;

-- DropForeignKey
ALTER TABLE `room_bookings` DROP FOREIGN KEY `room_bookings_createdById_fkey`;

-- AlterTable
ALTER TABLE `room_bookings` ADD COLUMN `cancelledAt` DATETIME(3) NULL,
    ADD COLUMN `cancelledById` VARCHAR(191) NULL;

-- Backfill: cancelled bookings made before this release.
UPDATE `room_bookings` SET `cancelledAt` = `updatedAt` WHERE `status` = 'CANCELLED' AND `cancelledAt` IS NULL;

-- AddForeignKey
ALTER TABLE `room_bookings` ADD CONSTRAINT `room_bookings_roomId_fkey` FOREIGN KEY (`roomId`) REFERENCES `rooms`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `room_bookings` ADD CONSTRAINT `room_bookings_meetingId_fkey` FOREIGN KEY (`meetingId`) REFERENCES `meetings`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `room_bookings` ADD CONSTRAINT `room_bookings_organizerId_fkey` FOREIGN KEY (`organizerId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `room_bookings` ADD CONSTRAINT `room_bookings_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `room_bookings` ADD CONSTRAINT `room_bookings_cancelledById_fkey` FOREIGN KEY (`cancelledById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
