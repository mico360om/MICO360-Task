-- Arabic version (Dec 2026): a door screen has no signed-in person, so each room says the language its door screens
-- show (en / ar). Additive: every room keeps English.
ALTER TABLE `rooms` ADD COLUMN `doorLanguage` VARCHAR(8) NOT NULL DEFAULT 'en';
