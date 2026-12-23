-- Backup and recovery (23 Dec 2026): each copy remembers when it was last checked and how it went, and a third
-- kind of copy — the safety backup made just before a Restore. Additive only: three new columns that may be empty
-- and one more allowed value; no row is changed, and the version before this one never reads them.
ALTER TABLE `backup_runs`
    ADD COLUMN `checkedAt` DATETIME(3) NULL,
    ADD COLUMN `checkStatus` VARCHAR(16) NULL,
    ADD COLUMN `checkError` TEXT NULL,
    MODIFY `trigger` ENUM('NIGHTLY', 'MANUAL', 'SAFETY') NOT NULL;
