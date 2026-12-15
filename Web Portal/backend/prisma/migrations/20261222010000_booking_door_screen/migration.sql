-- Several doors per room (Dec 2026): which door screen a Book now was made at. Additive: older bookings keep null,
-- and a screen's record removed for good leaves its bookings (SET NULL).
ALTER TABLE `room_bookings` ADD COLUMN `doorTabletId` VARCHAR(191) NULL;

ALTER TABLE `room_bookings` ADD CONSTRAINT `room_bookings_doorTabletId_fkey` FOREIGN KEY (`doorTabletId`) REFERENCES `room_tablets`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
