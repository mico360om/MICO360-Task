-- Monthly report improvements (owner, 21 Dec 2026, Plans/monthly-management-reporting/improvements-dec21.md): additions only.
-- New columns are nullable or have a DEFAULT and the two new tables start empty, so no existing row changes and
-- v1.48.1 keeps working on the migrated database (rollback). needsApproval 0 on the old rows = made before approvals.

-- AlterTable
ALTER TABLE `report_templates` ADD COLUMN `draftAt` DATETIME(3) NULL,
    ADD COLUMN `draftById` VARCHAR(191) NULL,
    ADD COLUMN `draftLang` VARCHAR(2) NULL,
    ADD COLUMN `draftName` VARCHAR(200) NULL,
    ADD COLUMN `draftRev` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `draftSections` JSON NULL,
    ADD COLUMN `readyKey` VARCHAR(40) NULL;

-- AlterTable
ALTER TABLE `management_reports` ADD COLUMN `approvedAt` DATETIME(3) NULL,
    ADD COLUMN `approvedById` VARCHAR(191) NULL,
    ADD COLUMN `decisions` TEXT NULL,
    ADD COLUMN `needsApproval` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `note` TEXT NULL,
    ADD COLUMN `rev` INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `report_scope_settings` ADD COLUMN `attachPdf` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `management_report_recipients` (
    `id` VARCHAR(191) NOT NULL,
    `sendId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `name` VARCHAR(200) NOT NULL DEFAULT '',
    `email` VARCHAR(254) NOT NULL DEFAULT '',
    `role` VARCHAR(4) NOT NULL DEFAULT 'TO',
    `via` VARCHAR(10) NOT NULL DEFAULT 'LINK',
    `result` VARCHAR(10) NOT NULL DEFAULT 'SENDING',
    `reason` VARCHAR(30) NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `management_report_recipients_sendId_idx`(`sendId`),
    INDEX `management_report_recipients_userId_idx`(`userId`),
    INDEX `management_report_recipients_email_idx`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `report_cc` (
    `id` VARCHAR(191) NOT NULL,
    `scopeKey` VARCHAR(191) NOT NULL DEFAULT '',
    `userId` VARCHAR(191) NULL,
    `email` VARCHAR(254) NULL,
    `name` VARCHAR(200) NOT NULL DEFAULT '',
    `addedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `report_cc_userId_idx`(`userId`),
    INDEX `report_cc_addedById_idx`(`addedById`),
    UNIQUE INDEX `report_cc_scopeKey_userId_key`(`scopeKey`, `userId`),
    UNIQUE INDEX `report_cc_scopeKey_email_key`(`scopeKey`, `email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `report_templates_draftById_idx` ON `report_templates`(`draftById`);

-- CreateIndex
CREATE INDEX `management_reports_approvedById_idx` ON `management_reports`(`approvedById`);

-- AddForeignKey
ALTER TABLE `report_templates` ADD CONSTRAINT `report_templates_draftById_fkey` FOREIGN KEY (`draftById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `management_reports` ADD CONSTRAINT `management_reports_approvedById_fkey` FOREIGN KEY (`approvedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `management_report_recipients` ADD CONSTRAINT `management_report_recipients_sendId_fkey` FOREIGN KEY (`sendId`) REFERENCES `management_report_sends`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `management_report_recipients` ADD CONSTRAINT `management_report_recipients_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_cc` ADD CONSTRAINT `report_cc_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_cc` ADD CONSTRAINT `report_cc_addedById_fkey` FOREIGN KEY (`addedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

