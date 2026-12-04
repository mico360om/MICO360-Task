-- 1.29 (owner, 4 Dec 2026): a building can be in several companies, or in every company (also ones added later).
-- Rooms follow their building; a room can be limited to some of the building's companies (rooms.companyLimit).
-- buildings.companyId stays as the building's home company; rooms.sharedWith (1.28) is kept, no longer read.

-- AlterTable
ALTER TABLE `buildings` ADD COLUMN `allCompanies` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `rooms` ADD COLUMN `companyLimit` JSON NULL;

-- CreateTable
CREATE TABLE `building_companies` (
    `buildingId` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NOT NULL,

    INDEX `building_companies_companyId_idx`(`companyId`),
    PRIMARY KEY (`buildingId`, `companyId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `building_companies` ADD CONSTRAINT `building_companies_buildingId_fkey` FOREIGN KEY (`buildingId`) REFERENCES `buildings`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `building_companies` ADD CONSTRAINT `building_companies_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


-- ── Backfill: everyone who could book a room before can book it after ─────────────────────────────────────
-- (Deterministic statements only — the live database logs statements: no LIMIT, no row-order dependence.)

-- 1. Each building is in its own company.
INSERT INTO `building_companies` (`buildingId`, `companyId`)
SELECT b.`id`, b.`companyId` FROM `buildings` b;

-- 2. A building with a room that was shared with all companies is in all companies.
UPDATE `buildings` SET `allCompanies` = true
WHERE `id` IN (
  SELECT r.`buildingId` FROM `rooms` r
  WHERE COALESCE(JSON_TYPE(r.`sharedWith`), '') = 'STRING' AND JSON_UNQUOTE(r.`sharedWith`) = 'all'
);

-- 3. The companies a room was shared with become companies of its building too.
INSERT INTO `building_companies` (`buildingId`, `companyId`)
SELECT DISTINCT r.`buildingId`, c.`id`
FROM `rooms` r
JOIN `companies` c ON JSON_CONTAINS(r.`sharedWith`, JSON_QUOTE(c.`id`)) = 1
WHERE COALESCE(JSON_TYPE(r.`sharedWith`), '') = 'ARRAY'
  AND NOT EXISTS (SELECT 1 FROM `building_companies` bc WHERE bc.`buildingId` = r.`buildingId` AND bc.`companyId` = c.`id`);

-- 4. Each room keeps exactly the companies that could book it, as its limit: its own company plus the ones it
--    was shared with (a room shared with all companies follows its building, now in all companies).
UPDATE `rooms` SET `companyLimit` = CASE
    WHEN COALESCE(JSON_TYPE(`sharedWith`), '') = 'ARRAY' THEN JSON_ARRAY_INSERT(`sharedWith`, '$[0]', `companyId`)
    ELSE JSON_ARRAY(`companyId`)
  END
WHERE NOT (COALESCE(JSON_TYPE(`sharedWith`), '') = 'STRING' AND COALESCE(JSON_UNQUOTE(`sharedWith`), '') = 'all');

-- 5. A limit that covers every company of its building changes nothing: the room simply follows the building.
UPDATE `rooms` r SET r.`companyLimit` = NULL
WHERE r.`companyLimit` IS NOT NULL
  AND EXISTS (SELECT 1 FROM `buildings` b WHERE b.`id` = r.`buildingId` AND b.`allCompanies` = false)
  AND NOT EXISTS (
    SELECT 1 FROM `building_companies` bc
    WHERE bc.`buildingId` = r.`buildingId` AND JSON_CONTAINS(r.`companyLimit`, JSON_QUOTE(bc.`companyId`)) = 0
  );
