-- 1.26.0 Meeting co-editing: co-organizers (a switch on a staff attendee) and the meeting History index.
ALTER TABLE `meeting_attendees` ADD COLUMN `isOrganizer` BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX `audit_logs_module_entityId_createdAt_idx` ON `audit_logs`(`module`, `entityId`, `createdAt`);
