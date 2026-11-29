ALTER TABLE "fee_policies"
ADD COLUMN IF NOT EXISTS "free_delivery_threshold_paise" INTEGER NOT NULL DEFAULT 59900;
