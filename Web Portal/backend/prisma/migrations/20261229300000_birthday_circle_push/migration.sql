-- Birthdays (owner, 20 Dec 2026): each company's "Phone alert to the close circle", ON for every company (existing
-- ones included), so the daily list behaves exactly as built until a company turns it off. Additive only: v1.47.1
-- and the first birthdays release keep working on the migrated database (rollback).
-- AlterTable
ALTER TABLE `companies` ADD COLUMN `birthdayCirclePush` BOOLEAN NOT NULL DEFAULT true;
