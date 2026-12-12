-- Data policy (12 Dec 2026): the daily clean-up finds old notifications and email log rows by their date.
CREATE INDEX `notifications_createdAt_idx` ON `notifications`(`createdAt`);
CREATE INDEX `email_log_createdAt_idx` ON `email_log`(`createdAt`);
