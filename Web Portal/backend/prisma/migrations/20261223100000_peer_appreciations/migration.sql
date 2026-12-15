-- Colleague appreciations (15 Dec 2026): a colleague's appreciation keeps peerKey (<sender>:<recipient>:<day>, unique:
-- one to the same person a day); the weekly limit counts a person's sends by senderId + createdAt.
ALTER TABLE `appreciations` ADD COLUMN `peerKey` VARCHAR(100) NULL;
CREATE UNIQUE INDEX `appreciations_peerKey_key` ON `appreciations`(`peerKey`);
CREATE INDEX `appreciations_senderId_createdAt_idx` ON `appreciations`(`senderId`, `createdAt`);
