-- Department Management (owner, 20 Dec 2026, Plans/department-management/design.md §8): additive only.
-- Every existing department becomes shared ('shared' scope key) and active; every new column has a database default,
-- so v1.47.1's create({ data: { name } }) keeps working after a rollback. The name index becomes unique per scope
-- (and the optional code too) in ONE ALTER TABLE: today's names are already unique, so it can't clash.
-- AlterTable
ALTER TABLE `departments` ADD COLUMN `scopeKey` VARCHAR(191) NOT NULL DEFAULT 'shared',
    ADD COLUMN `companyId` VARCHAR(191) NULL,
    ADD COLUMN `code` VARCHAR(12) NULL,
    ADD COLUMN `description` VARCHAR(500) NULL,
    ADD COLUMN `active` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    DROP INDEX `departments_name_key`,
    ADD UNIQUE INDEX `departments_scopeKey_name_key`(`scopeKey`, `name`),
    ADD UNIQUE INDEX `departments_scopeKey_code_key`(`scopeKey`, `code`),
    ADD INDEX `departments_companyId_idx`(`companyId`);

-- CreateTable
CREATE TABLE `department_heads` (
    `departmentId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `department_heads_userId_idx`(`userId`),
    PRIMARY KEY (`departmentId`, `userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `project_departments` (
    `projectId` VARCHAR(191) NOT NULL,
    `departmentId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `project_departments_departmentId_idx`(`departmentId`),
    PRIMARY KEY (`projectId`, `departmentId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `departments` ADD CONSTRAINT `departments_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `department_heads` ADD CONSTRAINT `department_heads_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `departments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `department_heads` ADD CONSTRAINT `department_heads_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `project_departments` ADD CONSTRAINT `project_departments_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `project_departments` ADD CONSTRAINT `project_departments_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `departments`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
