-- 1.34.1 (review 7 Dec 2026, rows 58 and 61): indexes only, no data change.
--  * action_items(taskId), meeting_notes(taskId): finding the meeting items and notes converted to a task (a task's
--    action items, a merge, a Recycle Bin erase) read the whole table.
--  * notifications(userId, createdAt): the Notifications list (a person's newest first) sorted all their notices.
-- Written to be safe to run twice (docs/MIGRATIONS.md): MySQL 8 has no CREATE INDEX IF NOT EXISTS, so each index
-- is created only when information_schema does not list it yet — the same on MariaDB and MySQL.

-- CreateIndex
SET @sql := (SELECT IF(COUNT(*) = 0, 'CREATE INDEX `action_items_taskId_idx` ON `action_items`(`taskId`)', 'DO 0')
  FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'action_items' AND index_name = 'action_items_taskId_idx');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- CreateIndex
SET @sql := (SELECT IF(COUNT(*) = 0, 'CREATE INDEX `meeting_notes_taskId_idx` ON `meeting_notes`(`taskId`)', 'DO 0')
  FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'meeting_notes' AND index_name = 'meeting_notes_taskId_idx');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- CreateIndex
SET @sql := (SELECT IF(COUNT(*) = 0, 'CREATE INDEX `notifications_userId_createdAt_idx` ON `notifications`(`userId`, `createdAt`)', 'DO 0')
  FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'notifications' AND index_name = 'notifications_userId_createdAt_idx');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
