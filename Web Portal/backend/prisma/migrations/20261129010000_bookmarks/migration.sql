-- 1.25.0 Bookmarks: a person's own bookmarks on tasks and comments (with an optional private note).
CREATE TABLE `bookmarks` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `taskId` VARCHAR(191) NOT NULL,
    `commentId` VARCHAR(191) NULL,
    `target` VARCHAR(64) NOT NULL,
    `note` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `bookmarks_userId_target_key`(`userId`, `target`),
    INDEX `bookmarks_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `bookmarks_taskId_idx`(`taskId`),
    INDEX `bookmarks_commentId_idx`(`commentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `bookmarks` ADD CONSTRAINT `bookmarks_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `bookmarks` ADD CONSTRAINT `bookmarks_taskId_fkey` FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `bookmarks` ADD CONSTRAINT `bookmarks_commentId_fkey` FOREIGN KEY (`commentId`) REFERENCES `task_comments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
