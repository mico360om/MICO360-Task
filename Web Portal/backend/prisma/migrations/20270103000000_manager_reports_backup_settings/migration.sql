-- 26 Dec 2026 (owner): company Managers build and send their company's management report. A Manager asks the
-- administrators to approve a draft: when, and who (told once it is approved). Nothing existing changes.
ALTER TABLE `management_reports`
  ADD COLUMN `approvalAskedAt` DATETIME(3) NULL,
  ADD COLUMN `approvalAskedById` VARCHAR(191) NULL;

-- 26 Dec 2026 (owner): locked backup copies also hold the hosting settings: how many (null: a copy made before, 0: left out).
ALTER TABLE `backup_runs` ADD COLUMN `settingsCount` INTEGER NULL;
