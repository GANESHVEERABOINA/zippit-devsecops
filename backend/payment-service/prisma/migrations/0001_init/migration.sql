CREATE TYPE "SimulatedPaymentMethod" AS ENUM ('UPI_SIM', 'CARD_SIM', 'COD_SIM');
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUND_PENDING', 'REFUNDED');
CREATE TYPE "SettlementStatus" AS ENUM ('PENDING', 'COMPLETED', 'REVERSED');

CREATE TABLE "fee_policies" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL DEFAULT 'DEFAULT',
    "delivery_charge_paise" INTEGER NOT NULL DEFAULT 3000,
    "platform_fee_paise" INTEGER NOT NULL DEFAULT 500,
    "store_commission_bps" INTEGER NOT NULL DEFAULT 1000,
    "updated_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "fee_policies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "payment_transactions" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "store_owner_user_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "method" "SimulatedPaymentMethod" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "is_simulated" BOOLEAN NOT NULL DEFAULT true,
    "subtotal_paise" INTEGER NOT NULL,
    "delivery_charge_paise" INTEGER NOT NULL,
    "platform_fee_paise" INTEGER NOT NULL,
    "customer_total_paise" INTEGER NOT NULL,
    "store_commission_bps" INTEGER NOT NULL,
    "store_commission_paise" INTEGER NOT NULL,
    "store_net_settlement_paise" INTEGER NOT NULL,
    "partner_compensation_paise" INTEGER NOT NULL,
    "platform_gross_revenue_paise" INTEGER NOT NULL,
    "failure_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "refund_records" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "is_simulated" BOOLEAN NOT NULL DEFAULT true,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "refund_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "store_settlements" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "store_owner_user_id" UUID NOT NULL,
    "gross_subtotal_paise" INTEGER NOT NULL,
    "commission_paise" INTEGER NOT NULL,
    "net_settlement_paise" INTEGER NOT NULL,
    "platform_fee_paise" INTEGER NOT NULL,
    "platform_gross_paise" INTEGER NOT NULL,
    "status" "SettlementStatus" NOT NULL DEFAULT 'COMPLETED',
    "is_simulated" BOOLEAN NOT NULL DEFAULT true,
    "settled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "store_settlements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "partner_earnings" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "partner_user_id" UUID NOT NULL,
    "compensation_paise" INTEGER NOT NULL,
    "is_simulated" BOOLEAN NOT NULL DEFAULT true,
    "earned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "partner_earnings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "event_version" TEXT NOT NULL DEFAULT '1.0',
    "correlation_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "processed_events" (
    "event_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "consumer_service" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id")
);

CREATE UNIQUE INDEX "fee_policies_code_key" ON "fee_policies"("code");
CREATE UNIQUE INDEX "payment_transactions_order_id_key" ON "payment_transactions"("order_id");
CREATE UNIQUE INDEX "payment_transactions_idempotency_key_key" ON "payment_transactions"("idempotency_key");
CREATE INDEX "payment_transactions_customer_id_created_at_idx" ON "payment_transactions"("customer_id", "created_at");
CREATE INDEX "payment_transactions_store_id_status_idx" ON "payment_transactions"("store_id", "status");
CREATE UNIQUE INDEX "refund_records_payment_id_key" ON "refund_records"("payment_id");
CREATE UNIQUE INDEX "refund_records_order_id_key" ON "refund_records"("order_id");
CREATE UNIQUE INDEX "store_settlements_order_id_key" ON "store_settlements"("order_id");
CREATE INDEX "store_settlements_store_id_settled_at_idx" ON "store_settlements"("store_id", "settled_at");
CREATE INDEX "store_settlements_store_owner_user_id_idx" ON "store_settlements"("store_owner_user_id");
CREATE UNIQUE INDEX "partner_earnings_order_id_key" ON "partner_earnings"("order_id");
CREATE INDEX "partner_earnings_partner_user_id_earned_at_idx" ON "partner_earnings"("partner_user_id", "earned_at");
CREATE UNIQUE INDEX "outbox_events_event_id_key" ON "outbox_events"("event_id");
CREATE INDEX "outbox_events_published_at_created_at_idx" ON "outbox_events"("published_at", "created_at");

ALTER TABLE "refund_records" ADD CONSTRAINT "refund_records_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
