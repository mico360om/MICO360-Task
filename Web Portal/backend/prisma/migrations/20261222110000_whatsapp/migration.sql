-- WhatsApp notifications (15 Dec 2026): additive only. A person's channel for urgent alerts (SMS, WHATSAPP or BOTH;
-- default SMS as before) and whether a failed WhatsApp message falls back to SMS; each outbox row's channel and Meta's
-- message id (wamid) for delivery reports.
ALTER TABLE `users` ADD COLUMN `urgentChannel` VARCHAR(10) NOT NULL DEFAULT 'SMS';
ALTER TABLE `users` ADD COLUMN `whatsappFallback` BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE `sms_messages` ADD COLUMN `channel` VARCHAR(10) NULL;
ALTER TABLE `sms_messages` ADD COLUMN `providerMessageId` VARCHAR(191) NULL;
CREATE INDEX `sms_messages_providerMessageId_idx` ON `sms_messages`(`providerMessageId`);
