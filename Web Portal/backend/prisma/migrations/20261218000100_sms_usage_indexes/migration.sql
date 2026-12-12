-- SMS usage (owner, 12 Dec 2026): SMS records are kept forever, and System Settings → SMS → SMS log counts them by when
-- the gateway took each one and when it failed. These indexes keep those counts quick. MySQL 8 and MariaDB 11.8 alike.

-- CreateIndex
CREATE INDEX `sms_messages_acceptedAt_idx` ON `sms_messages`(`acceptedAt`);

-- CreateIndex
CREATE INDEX `sms_messages_failedAt_idx` ON `sms_messages`(`failedAt`);
