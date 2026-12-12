-- Several SMS gateways (owner, 12 Dec 2026): the gateway that sent a message is now its id in the gateway list, with
-- its name at send time. The old main gateway and backup phone become the gateways `main` ("Main phone") and
-- `backup` ("Backup phone") — the server makes that list from their saved details on first read.
ALTER TABLE `sms_messages` MODIFY `gateway` VARCHAR(40) NULL;
ALTER TABLE `sms_messages` ADD COLUMN `gatewayName` VARCHAR(60) NULL;
UPDATE `sms_messages` SET `gateway` = 'main', `gatewayName` = 'Main phone' WHERE `gateway` = 'MAIN';
UPDATE `sms_messages` SET `gateway` = 'backup', `gatewayName` = 'Backup phone' WHERE `gateway` = 'BACKUP';
