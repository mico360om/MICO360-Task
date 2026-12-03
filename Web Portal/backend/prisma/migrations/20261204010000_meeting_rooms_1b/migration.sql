-- 1.28 Meeting rooms stage 1b: room rules, approvals, door settings, room PINs, door tablets and QR requests. New tables and columns only.
-- AlterTable
ALTER TABLE `meetings` ADD COLUMN `roomPrivate` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `room_bookings` ADD COLUMN `atDoor` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `checkedInAt` DATETIME(3) NULL,
    ADD COLUMN `decidedAt` DATETIME(3) NULL,
    ADD COLUMN `decidedById` VARCHAR(191) NULL,
    ADD COLUMN `declineReason` VARCHAR(300) NULL,
    ADD COLUMN `freedAt` DATETIME(3) NULL,
    ADD COLUMN `private` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `remindedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `rooms` ADD COLUMN `bookAheadDays` INTEGER NULL,
    ADD COLUMN `bookerIds` JSON NULL,
    ADD COLUMN `bookerRoles` JSON NULL,
    ADD COLUMN `checkInGrace` INTEGER NOT NULL DEFAULT 10,
    ADD COLUMN `doorBookNow` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `doorCheckIn` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `doorEndEarly` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `doorExtend` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `doorIdentify` VARCHAR(8) NOT NULL DEFAULT 'PIN',
    ADD COLUMN `maxLength` INTEGER NULL,
    ADD COLUMN `minLength` INTEGER NULL,
    ADD COLUMN `needsApproval` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `openDays` JSON NULL,
    ADD COLUMN `openFrom` INTEGER NULL,
    ADD COLUMN `openUntil` INTEGER NULL,
    ADD COLUMN `privateAllowed` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `whoMayBook` VARCHAR(16) NOT NULL DEFAULT 'everyone';

-- CreateTable
CREATE TABLE `room_pins` (
    `userId` VARCHAR(191) NOT NULL,
    `pinHash` VARCHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `room_pins_pinHash_key`(`pinHash`),
    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `room_tablets` (
    `id` VARCHAR(191) NOT NULL,
    `roomId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `pairingCodeHash` VARCHAR(64) NULL,
    `pairingExpiresAt` DATETIME(3) NULL,
    `tokenHash` VARCHAR(64) NULL,
    `pairedAt` DATETIME(3) NULL,
    `revokedAt` DATETIME(3) NULL,
    `lastSeenAt` DATETIME(3) NULL,
    `battery` INTEGER NULL,
    `appVersion` VARCHAR(40) NULL,
    `offlineAlertedAt` DATETIME(3) NULL,
    `pinFailures` INTEGER NOT NULL DEFAULT 0,
    `pinLockedUntil` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `room_tablets_pairingCodeHash_key`(`pairingCodeHash`),
    UNIQUE INDEX `room_tablets_tokenHash_key`(`tokenHash`),
    INDEX `room_tablets_roomId_idx`(`roomId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `room_door_requests` (
    `id` VARCHAR(64) NOT NULL,
    `tabletId` VARCHAR(191) NOT NULL,
    `action` VARCHAR(16) NOT NULL,
    `minutes` INTEGER NULL,
    `bookingId` VARCHAR(191) NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `doneAt` DATETIME(3) NULL,
    `doneById` VARCHAR(191) NULL,
    `result` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `room_door_requests_tabletId_idx`(`tabletId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `room_bookings_status_startAt_idx` ON `room_bookings`(`status`, `startAt`);

-- AddForeignKey
ALTER TABLE `room_pins` ADD CONSTRAINT `room_pins_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `room_tablets` ADD CONSTRAINT `room_tablets_roomId_fkey` FOREIGN KEY (`roomId`) REFERENCES `rooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `room_door_requests` ADD CONSTRAINT `room_door_requests_tabletId_fkey` FOREIGN KEY (`tabletId`) REFERENCES `room_tablets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

