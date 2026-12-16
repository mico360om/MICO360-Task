-- Weather (owner, 16 Dec 2026): additive only. Each company's and each building's weather place - the name an
-- administrator picked from the city search and its latitude/longitude (all null: no weather there) - and each
-- person's own top-bar weather switch (shown by default) and temperature unit (C by default, or F).
ALTER TABLE `companies` ADD COLUMN `weatherPlace` VARCHAR(160) NULL;
ALTER TABLE `companies` ADD COLUMN `weatherLatitude` DOUBLE NULL;
ALTER TABLE `companies` ADD COLUMN `weatherLongitude` DOUBLE NULL;
ALTER TABLE `buildings` ADD COLUMN `weatherPlace` VARCHAR(160) NULL;
ALTER TABLE `buildings` ADD COLUMN `weatherLatitude` DOUBLE NULL;
ALTER TABLE `buildings` ADD COLUMN `weatherLongitude` DOUBLE NULL;
ALTER TABLE `users` ADD COLUMN `weatherShown` BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE `users` ADD COLUMN `temperatureUnit` VARCHAR(1) NOT NULL DEFAULT 'C';
