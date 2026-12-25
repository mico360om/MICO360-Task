-- Comment to task (25 Dec 2026, additive): a task made from a comment ("Make a task") remembers that comment, so the
-- comment shows "Task: MICO-40" and the task "From a comment on MICO-12". Nullable, no default; cleared when the
-- comment's row is really removed (a deleted comment only hides). Existing tasks came from no comment.
-- Works on MySQL 8 and MariaDB, and can safely run twice (docs/MIGRATIONS.md).

-- AlterTable
SET @sql := (SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tasks` ADD COLUMN `sourceCommentId` VARCHAR(191) NULL',
    'DO 0')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'tasks' AND column_name = 'sourceCommentId');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- CreateIndex (the tasks made from a comment)
SET @sql := (SELECT IF(COUNT(*) = 0,
    'CREATE INDEX `tasks_sourceCommentId_idx` ON `tasks`(`sourceCommentId`)',
    'DO 0')
  FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'tasks' AND index_name = 'tasks_sourceCommentId_idx');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- AddForeignKey
SET @sql := (SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tasks` ADD CONSTRAINT `tasks_sourceCommentId_fkey` FOREIGN KEY (`sourceCommentId`) REFERENCES `task_comments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE',
    'DO 0')
  FROM information_schema.table_constraints
  WHERE table_schema = DATABASE() AND table_name = 'tasks' AND constraint_name = 'tasks_sourceCommentId_fkey');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
