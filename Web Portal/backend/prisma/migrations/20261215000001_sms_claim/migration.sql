-- SMS alerts (review fix, 11 Dec 2026): a sweep claims each row (status SENDING, claimedAt) before it sends it, so two
-- sweeps at the same time (a kick and the minute's run, or two servers) never send the same message twice. A claim left
-- by a run that never finished is taken again after 10 minutes.

-- AlterTable
ALTER TABLE `sms_messages` ADD COLUMN `claimedAt` DATETIME(3) NULL;
