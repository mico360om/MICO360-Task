-- Custom task fields (15 Dec 2026): each project's own extra fields on its tasks ("Site", "Cost", "PO number") and
-- the tasks' values (stored as text in each type's one form, modules/tasks/task-fields.ts). Additive: two new
-- tables, nothing existing changes. Runs on MySQL 8 and MariaDB 11.8.

-- CreateTable
CREATE TABLE `project_task_fields` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `nameKey` VARCHAR(160) NOT NULL,
    `type` VARCHAR(20) NOT NULL,
    `options` JSON NULL,
    `currency` VARCHAR(3) NULL,
    `required` BOOLEAN NOT NULL DEFAULT false,
    `helpText` VARCHAR(200) NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `showOnCard` BOOLEAN NOT NULL DEFAULT false,
    `clientVisible` BOOLEAN NOT NULL DEFAULT false,
    `archivedAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `project_task_fields_projectId_position_idx`(`projectId`, `position`),
    UNIQUE INDEX `project_task_fields_projectId_nameKey_key`(`projectId`, `nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `task_field_values` (
    `id` VARCHAR(191) NOT NULL,
    `taskId` VARCHAR(191) NOT NULL,
    `fieldId` VARCHAR(191) NOT NULL,
    `value` TEXT NOT NULL,
    `updatedById` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `task_field_values_fieldId_idx`(`fieldId`),
    UNIQUE INDEX `task_field_values_taskId_fieldId_key`(`taskId`, `fieldId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `project_task_fields` ADD CONSTRAINT `project_task_fields_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `task_field_values` ADD CONSTRAINT `task_field_values_taskId_fkey` FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `task_field_values` ADD CONSTRAINT `task_field_values_fieldId_fkey` FOREIGN KEY (`fieldId`) REFERENCES `project_task_fields`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
