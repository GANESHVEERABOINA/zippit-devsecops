CREATE TYPE "AvailabilityStatus" AS ENUM ('IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK');
CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'COMMITTED', 'RELEASED', 'EXPIRED');
CREATE TYPE "AdjustmentType" AS ENUM ('RESTOCK', 'OFFLINE_SALE', 'PHYSICAL_RECONCILIATION', 'DAMAGE_WRITE_OFF', 'ORDER_DISCREPANCY');

CREATE TABLE "inventory_items" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "on_hand_qty" INTEGER NOT NULL CHECK ("on_hand_qty" >= 0),
    "reserved_qty" INTEGER NOT NULL DEFAULT 0 CHECK ("reserved_qty" >= 0 AND "reserved_qty" <= "on_hand_qty"),
    "low_stock_threshold" INTEGER NOT NULL DEFAULT 5,
    "availability_status" "AvailabilityStatus" NOT NULL DEFAULT 'IN_STOCK',
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_reservations" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "committed_at" TIMESTAMP(3),
    "released_at" TIMESTAMP(3),
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inventory_reservations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_reservation_items" (
    "id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
    CONSTRAINT "inventory_reservation_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_adjustments" (
    "id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "type" "AdjustmentType" NOT NULL,
    "quantity_delta" INTEGER NOT NULL,
    "previous_on_hand" INTEGER NOT NULL,
    "new_on_hand" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inventory_adjustments_pkey" PRIMARY KEY ("id")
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

CREATE UNIQUE INDEX "inventory_items_listing_id_key" ON "inventory_items"("listing_id");
CREATE INDEX "inventory_items_store_id_availability_status_idx" ON "inventory_items"("store_id", "availability_status");
CREATE UNIQUE INDEX "inventory_reservations_order_id_key" ON "inventory_reservations"("order_id");
CREATE INDEX "inventory_reservations_status_expires_at_idx" ON "inventory_reservations"("status", "expires_at");
CREATE UNIQUE INDEX "inventory_reservation_items_reservation_id_listing_id_key" ON "inventory_reservation_items"("reservation_id", "listing_id");
CREATE INDEX "inventory_adjustments_store_id_created_at_idx" ON "inventory_adjustments"("store_id", "created_at");
CREATE UNIQUE INDEX "outbox_events_event_id_key" ON "outbox_events"("event_id");
CREATE INDEX "outbox_events_published_at_created_at_idx" ON "outbox_events"("published_at", "created_at");

ALTER TABLE "inventory_reservation_items" ADD CONSTRAINT "inventory_reservation_items_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "inventory_reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
