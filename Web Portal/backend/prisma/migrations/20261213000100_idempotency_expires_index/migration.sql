-- Offline app: the idempotency clean-up now looks rows up by expiry.
CREATE INDEX `idempotency_keys_expiresAt_idx` ON `idempotency_keys`(`expiresAt`);
