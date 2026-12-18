-- Task dependencies (owner, 18 Dec 2026): when a waiting task's people were told it is ready to start (its last
-- unfinished earlier task was finished). Set once and never cleared, so the notice goes once only. Null for every
-- existing task (nothing changes for them). MySQL 8 and MariaDB 11.8 alike.

-- AlterTable
ALTER TABLE `tasks` ADD COLUMN `readyNoticeAt` DATETIME(3) NULL;
