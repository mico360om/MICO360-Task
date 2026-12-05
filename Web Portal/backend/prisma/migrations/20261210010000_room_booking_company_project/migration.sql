-- Owner, 5 Dec 2026: "Give an option to select the company … the project also, project is optional. If project is
-- selected that show on Room Screen also." Who a room booking is for: a company and, optionally, a project. Both
-- nullable — every existing booking stays as it is (the door keeps showing the organizer's company for them).
-- Removing a company or project for good leaves the booking (ON DELETE SET NULL). No backfill.

-- AlterTable
ALTER TABLE `room_bookings` ADD COLUMN `companyId` VARCHAR(191) NULL,
    ADD COLUMN `projectId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `room_bookings_companyId_fkey` ON `room_bookings`(`companyId`);

-- CreateIndex
CREATE INDEX `room_bookings_projectId_fkey` ON `room_bookings`(`projectId`);

-- AddForeignKey
ALTER TABLE `room_bookings` ADD CONSTRAINT `room_bookings_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `companies`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `room_bookings` ADD CONSTRAINT `room_bookings_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
