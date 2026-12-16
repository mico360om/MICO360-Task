-- Door clarity (owner, 16 Dec 2026): "Show who booked" on a room's door screens. Additive: every room keeps showing
-- the organizer's name, as before.
ALTER TABLE `rooms` ADD COLUMN `doorShowOrganizer` BOOLEAN NOT NULL DEFAULT true;
