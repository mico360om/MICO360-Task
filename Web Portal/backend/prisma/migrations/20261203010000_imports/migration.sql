-- AlterTable
ALTER TABLE `users` ADD COLUMN `jobTitle` VARCHAR(120) NULL;

-- CreateTable
CREATE TABLE `import_batches` (
    `id` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `companyId` VARCHAR(191) NULL,
    `fileName` VARCHAR(255) NOT NULL,
    `added` INTEGER NOT NULL DEFAULT 0,
    `skipped` INTEGER NOT NULL DEFAULT 0,
    `problems` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `undoneAt` DATETIME(3) NULL,
    `undoneById` VARCHAR(191) NULL,
    `undoResult` JSON NULL,

    INDEX `import_batches_createdById_createdAt_idx`(`createdById`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `import_batch_items` (
    `batchId` VARCHAR(191) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `rowNumber` INTEGER NOT NULL,
    `label` VARCHAR(255) NOT NULL,
    `removedAt` DATETIME(3) NULL,

    INDEX `import_batch_items_entityId_idx`(`entityId`),
    PRIMARY KEY (`batchId`, `entityId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `import_batch_items` ADD CONSTRAINT `import_batch_items_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `import_batches`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

