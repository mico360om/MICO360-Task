-- SMS alerts (owner, 11 Dec 2026): "Send SMS only to these countries" (System Settings → SMS). Kept like the other SMS
-- settings, as a JSON value in system_settings (`sms.countries` = {"countries": [ISO codes]}). Oman alone at first: a
-- site without the setting gets it here; one that has it already keeps it. MySQL 8 and MariaDB 11.8 alike.

-- InsertDefault
INSERT IGNORE INTO `system_settings` (`key`, `value`, `updatedAt`)
VALUES ('sms.countries', JSON_OBJECT('countries', JSON_ARRAY('OM')), CURRENT_TIMESTAMP(3));
