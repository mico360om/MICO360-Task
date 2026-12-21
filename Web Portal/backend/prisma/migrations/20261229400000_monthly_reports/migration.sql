-- Monthly management reporting (owner, 20 Dec 2026, Plans/monthly-management-reporting/design.md §7): NEW tables only.
-- No existing table is altered and no row is added, so v1.47.1 keeps working on the migrated database (rollback).
-- Every NOT NULL column has a DEFAULT except ids, foreign keys and the JSON columns (MySQL cannot give JSON a default).

-- CreateTable
CREATE TABLE `report_templates` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) NOT NULL DEFAULT '',
    `lang` VARCHAR(2) NOT NULL DEFAULT 'en',
    `sections` JSON NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `status` VARCHAR(12) NOT NULL DEFAULT 'ACTIVE',
    `usedAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `report_templates_status_idx`(`status`),
    INDEX `report_templates_createdById_idx`(`createdById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `report_template_versions` (
    `id` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name` VARCHAR(200) NOT NULL DEFAULT '',
    `lang` VARCHAR(2) NOT NULL DEFAULT 'en',
    `sections` JSON NOT NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `report_template_versions_createdById_idx`(`createdById`),
    UNIQUE INDEX `report_template_versions_templateId_version_key`(`templateId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `report_assignments` (
    `id` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191) NOT NULL,
    `openDay` TINYINT NOT NULL DEFAULT 20,
    `dueDay` TINYINT NOT NULL DEFAULT 5,
    `startMonth` CHAR(7) NOT NULL DEFAULT '',
    `active` BOOLEAN NOT NULL DEFAULT true,
    `reviewManagers` BOOLEAN NOT NULL DEFAULT false,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `report_assignments_templateId_idx`(`templateId`),
    INDEX `report_assignments_active_idx`(`active`),
    INDEX `report_assignments_createdById_idx`(`createdById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `report_assignment_targets` (
    `id` VARCHAR(191) NOT NULL,
    `assignmentId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(10) NOT NULL DEFAULT '',
    `projectId` VARCHAR(191) NULL,
    `departmentId` VARCHAR(191) NULL,
    `targetKey` VARCHAR(200) NOT NULL DEFAULT '',

    INDEX `report_assignment_targets_targetKey_idx`(`targetKey`),
    INDEX `report_assignment_targets_assignmentId_idx`(`assignmentId`),
    INDEX `report_assignment_targets_projectId_idx`(`projectId`),
    INDEX `report_assignment_targets_departmentId_idx`(`departmentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `report_assignment_people` (
    `id` VARCHAR(191) NOT NULL,
    `assignmentId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `role` VARCHAR(10) NOT NULL DEFAULT '',

    INDEX `report_assignment_people_userId_idx`(`userId`),
    UNIQUE INDEX `report_assignment_people_assignmentId_userId_role_key`(`assignmentId`, `userId`, `role`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `monthly_reports` (
    `id` VARCHAR(191) NOT NULL,
    `assignmentId` VARCHAR(191) NOT NULL,
    `targetKey` VARCHAR(200) NOT NULL DEFAULT '',
    `kind` VARCHAR(10) NOT NULL DEFAULT '',
    `projectId` VARCHAR(191) NULL,
    `departmentId` VARCHAR(191) NULL,
    `month` CHAR(7) NOT NULL DEFAULT '',
    `templateId` VARCHAR(191) NOT NULL,
    `templateVersion` INTEGER NOT NULL DEFAULT 1,
    `structure` JSON NOT NULL,
    `lang` VARCHAR(2) NOT NULL DEFAULT 'en',
    `status` VARCHAR(14) NOT NULL DEFAULT 'PENDING',
    `openedOn` CHAR(10) NOT NULL DEFAULT '',
    `dueOn` CHAR(10) NOT NULL DEFAULT '',
    `openedLate` BOOLEAN NOT NULL DEFAULT false,
    `answers` JSON NOT NULL,
    `figures` JSON NULL,
    `figuresAt` DATETIME(3) NULL,
    `figuresFinal` BOOLEAN NOT NULL DEFAULT false,
    `version` INTEGER NOT NULL DEFAULT 0,
    `lockedById` VARCHAR(191) NULL,
    `lockedUntil` DATETIME(3) NULL,
    `submittedAt` DATETIME(3) NULL,
    `submittedById` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `approvedById` VARCHAR(191) NULL,
    `reopenCount` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `monthly_reports_month_status_idx`(`month`, `status`),
    INDEX `monthly_reports_assignmentId_idx`(`assignmentId`),
    INDEX `monthly_reports_lockedById_idx`(`lockedById`),
    INDEX `monthly_reports_submittedById_idx`(`submittedById`),
    INDEX `monthly_reports_approvedById_idx`(`approvedById`),
    UNIQUE INDEX `monthly_reports_targetKey_month_key`(`targetKey`, `month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `monthly_report_events` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `type` VARCHAR(20) NOT NULL DEFAULT '',
    `fieldId` VARCHAR(40) NULL,
    `body` TEXT NULL,
    `meta` JSON NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `monthly_report_events_reportId_createdAt_idx`(`reportId`, `createdAt`),
    INDEX `monthly_report_events_actorId_idx`(`actorId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `monthly_report_files` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `fieldId` VARCHAR(40) NOT NULL DEFAULT '',
    `fileKey` VARCHAR(300) NOT NULL DEFAULT '',
    `name` VARCHAR(255) NOT NULL DEFAULT '',
    `mime` VARCHAR(100) NOT NULL DEFAULT '',
    `size` INTEGER NOT NULL DEFAULT 0,
    `uploadedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `monthly_report_files_reportId_fieldId_idx`(`reportId`, `fieldId`),
    INDEX `monthly_report_files_uploadedById_idx`(`uploadedById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `management_reports` (
    `id` VARCHAR(191) NOT NULL,
    `scopeKey` VARCHAR(191) NOT NULL DEFAULT '',
    `companyId` VARCHAR(191) NULL,
    `month` CHAR(7) NOT NULL DEFAULT '',
    `version` INTEGER NOT NULL DEFAULT 1,
    `content` JSON NOT NULL,
    `summary` JSON NULL,
    `summarySource` VARCHAR(8) NOT NULL DEFAULT 'none',
    `summaryLang` VARCHAR(2) NOT NULL DEFAULT 'en',
    `inputsHash` CHAR(64) NOT NULL DEFAULT '',
    `builtById` VARCHAR(191) NULL,
    `builtAuto` BOOLEAN NOT NULL DEFAULT false,
    `pdfKey` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `management_reports_companyId_idx`(`companyId`),
    INDEX `management_reports_builtById_idx`(`builtById`),
    UNIQUE INDEX `management_reports_scopeKey_month_version_key`(`scopeKey`, `month`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `management_report_sends` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `sentById` VARCHAR(191) NULL,
    `auto` BOOLEAN NOT NULL DEFAULT false,
    `recipients` INTEGER NOT NULL DEFAULT 0,
    `version` INTEGER NOT NULL DEFAULT 1,
    `sentAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `management_report_sends_reportId_idx`(`reportId`),
    INDEX `management_report_sends_sentById_idx`(`sentById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `report_distribution` (
    `id` VARCHAR(191) NOT NULL,
    `scopeKey` VARCHAR(191) NOT NULL DEFAULT '',
    `kind` VARCHAR(10) NOT NULL DEFAULT '',
    `userId` VARCHAR(191) NULL,

    INDEX `report_distribution_userId_idx`(`userId`),
    UNIQUE INDEX `report_distribution_scopeKey_kind_userId_key`(`scopeKey`, `kind`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `report_scope_settings` (
    `id` VARCHAR(191) NOT NULL,
    `scopeKey` VARCHAR(191) NOT NULL DEFAULT '',
    `consolidationDay` TINYINT NOT NULL DEFAULT 10,
    `autoBuild` BOOLEAN NOT NULL DEFAULT true,
    `autoSend` BOOLEAN NOT NULL DEFAULT false,
    `autoById` VARCHAR(191) NULL,
    `autoAi` BOOLEAN NOT NULL DEFAULT false,
    `autoAiById` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `report_scope_settings_scopeKey_key`(`scopeKey`),
    INDEX `report_scope_settings_autoById_idx`(`autoById`),
    INDEX `report_scope_settings_autoAiById_idx`(`autoAiById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `monthly_summary_cache` (
    `id` VARCHAR(191) NOT NULL,
    `hash` CHAR(64) NOT NULL DEFAULT '',
    `lang` VARCHAR(2) NOT NULL DEFAULT 'en',
    `summary` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `monthly_summary_cache_hash_key`(`hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `report_templates` ADD CONSTRAINT `report_templates_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_template_versions` ADD CONSTRAINT `report_template_versions_templateId_fkey` FOREIGN KEY (`templateId`) REFERENCES `report_templates`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_template_versions` ADD CONSTRAINT `report_template_versions_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_assignments` ADD CONSTRAINT `report_assignments_templateId_fkey` FOREIGN KEY (`templateId`) REFERENCES `report_templates`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_assignments` ADD CONSTRAINT `report_assignments_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_assignment_targets` ADD CONSTRAINT `report_assignment_targets_assignmentId_fkey` FOREIGN KEY (`assignmentId`) REFERENCES `report_assignments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_assignment_targets` ADD CONSTRAINT `report_assignment_targets_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_assignment_targets` ADD CONSTRAINT `report_assignment_targets_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `departments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_assignment_people` ADD CONSTRAINT `report_assignment_people_assignmentId_fkey` FOREIGN KEY (`assignmentId`) REFERENCES `report_assignments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_assignment_people` ADD CONSTRAINT `report_assignment_people_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `monthly_reports` ADD CONSTRAINT `monthly_reports_assignmentId_fkey` FOREIGN KEY (`assignmentId`) REFERENCES `report_assignments`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `monthly_reports` ADD CONSTRAINT `monthly_reports_lockedById_fkey` FOREIGN KEY (`lockedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `monthly_reports` ADD CONSTRAINT `monthly_reports_submittedById_fkey` FOREIGN KEY (`submittedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `monthly_reports` ADD CONSTRAINT `monthly_reports_approvedById_fkey` FOREIGN KEY (`approvedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `monthly_report_events` ADD CONSTRAINT `monthly_report_events_reportId_fkey` FOREIGN KEY (`reportId`) REFERENCES `monthly_reports`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `monthly_report_events` ADD CONSTRAINT `monthly_report_events_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `monthly_report_files` ADD CONSTRAINT `monthly_report_files_reportId_fkey` FOREIGN KEY (`reportId`) REFERENCES `monthly_reports`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `monthly_report_files` ADD CONSTRAINT `monthly_report_files_uploadedById_fkey` FOREIGN KEY (`uploadedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `management_reports` ADD CONSTRAINT `management_reports_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `companies`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `management_reports` ADD CONSTRAINT `management_reports_builtById_fkey` FOREIGN KEY (`builtById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `management_report_sends` ADD CONSTRAINT `management_report_sends_reportId_fkey` FOREIGN KEY (`reportId`) REFERENCES `management_reports`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `management_report_sends` ADD CONSTRAINT `management_report_sends_sentById_fkey` FOREIGN KEY (`sentById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_distribution` ADD CONSTRAINT `report_distribution_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_scope_settings` ADD CONSTRAINT `report_scope_settings_autoById_fkey` FOREIGN KEY (`autoById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_scope_settings` ADD CONSTRAINT `report_scope_settings_autoAiById_fkey` FOREIGN KEY (`autoAiById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

