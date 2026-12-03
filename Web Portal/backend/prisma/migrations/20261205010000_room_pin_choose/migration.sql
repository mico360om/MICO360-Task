-- 1.28 owner change 3 Dec: people choose their own room PIN (4-6 digits, not unique; no row = 1234).
-- PINs made by the server before were hashed without the person, so they can't be checked any more:
-- everyone goes back to the starting PIN 1234.
DELETE FROM `room_pins`;

-- DropIndex
DROP INDEX `room_pins_pinHash_key` ON `room_pins`;
