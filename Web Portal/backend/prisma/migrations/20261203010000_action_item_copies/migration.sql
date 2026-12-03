-- Import from previous MOM: an action item copied from an earlier meeting's is linked to it (a chain).
-- AlterTable
ALTER TABLE `action_items` ADD COLUMN `copiedFromId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `action_items_copiedFromId_idx` ON `action_items`(`copiedFromId`);

-- AddForeignKey
ALTER TABLE `action_items` ADD CONSTRAINT `action_items_copiedFromId_fkey` FOREIGN KEY (`copiedFromId`) REFERENCES `action_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
