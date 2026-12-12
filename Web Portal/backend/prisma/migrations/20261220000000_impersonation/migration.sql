-- Sign in as (12 Dec 2026): an administrator signed in as someone else. Every row written then keeps who really did it.
-- AlterTable
ALTER TABLE `audit_logs` ADD COLUMN `actedById` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `task_activity` ADD COLUMN `actedById` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `task_comments` ADD COLUMN `actedById` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `chat_messages` ADD COLUMN `actedById` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `audit_logs_actedById_idx` ON `audit_logs`(`actedById`);
