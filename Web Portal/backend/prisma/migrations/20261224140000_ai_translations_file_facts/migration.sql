-- AI lane D (16 Dec 2026): "Translate on the spot" keeps each translation (text hash + language), and "Read with AI"
-- keeps the facts found in a task file (deleted with the file).
CREATE TABLE `ai_translations` (
    `hash` VARCHAR(64) NOT NULL,
    `lang` VARCHAR(5) NOT NULL,
    `text` MEDIUMTEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ai_translations_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`hash`, `lang`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ai_file_facts` (
    `fileId` VARCHAR(191) NOT NULL,
    `facts` JSON NOT NULL,
    `method` VARCHAR(8) NULL,
    `readById` VARCHAR(191) NOT NULL,
    `readAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`fileId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `ai_file_facts` ADD CONSTRAINT `ai_file_facts_fileId_fkey` FOREIGN KEY (`fileId`) REFERENCES `task_attachments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
