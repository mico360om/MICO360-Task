-- More SMS (owner, approved 12 Dec 2026): the sign-in code by SMS. Each person's choice (EMAIL or SMS) and, on a sign-in
-- challenge, the masked number its newest code went to by SMS (null: by email). The code itself is never stored.

-- AlterTable
ALTER TABLE `users` ADD COLUMN `signInCodeBy` VARCHAR(8) NOT NULL DEFAULT 'EMAIL';

-- AlterTable
ALTER TABLE `sign_in_challenges` ADD COLUMN `sentVia` VARCHAR(40) NULL;
