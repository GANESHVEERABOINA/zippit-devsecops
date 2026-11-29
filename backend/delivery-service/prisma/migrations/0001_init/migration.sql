CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TYPE "PartnerApprovalStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'SUSPENDED', 'REJECTED');
CREATE TYPE "PartnerAvailabilityStatus" AS ENUM ('OFFLINE', 'ONLINE_AVAILABLE', 'ON_DELIVERY');
CREATE TYPE "AssignmentStatus" AS ENUM ('OFFERED', 'ACCEPTED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'EXPIRED');
CREATE TYPE "OfferAttemptStatus" AS ENUM ('OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED');

CREATE TABLE "delivery_partners" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "vehicle_type" TEXT NOT NULL,
    "vehicle_number" TEXT NOT NULL,
    "approval_status" "PartnerApprovalStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "availability_status" "PartnerAvailabilityStatus" NOT NULL DEFAULT 'OFFLINE',
    "current_area" TEXT NOT NULL,
    "current_lat" DOUBLE PRECISION NOT NULL,
    "current_lng" DOUBLE PRECISION NOT NULL,
    "current_location" geography(Point, 4326),
    "active_assignment_count" INTEGER NOT NULL DEFAULT 0,
    "rating_avg" DOUBLE PRECISION NOT NULL DEFAULT 5.0,
    "completed_deliveries" INTEGER NOT NULL DEFAULT 0,
    "last_heartbeat_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "delivery_partners_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "delivery_assignments" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "order_number" TEXT NOT NULL,
    "store_id" UUID NOT NULL,
    "store_name" TEXT NOT NULL,
    "pickup_lat" DOUBLE PRECISION NOT NULL,
    "pickup_lng" DOUBLE PRECISION NOT NULL,
    "customer_id" UUID NOT NULL,
    "delivery_label" TEXT NOT NULL,
    "delivery_area" TEXT NOT NULL,
    "delivery_address_line" TEXT NOT NULL,
    "delivery_lat" DOUBLE PRECISION NOT NULL,
    "delivery_lng" DOUBLE PRECISION NOT NULL,
    "partner_id" UUID,
    "partner_user_id" UUID,
    "status" "AssignmentStatus" NOT NULL DEFAULT 'OFFERED',
    "compensation_paise" INTEGER NOT NULL DEFAULT 3000,
    "offer_expires_at" TIMESTAMP(3),
    "accepted_at" TIMESTAMP(3),
    "picked_up_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "cancellation_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "delivery_assignments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "delivery_offer_attempts" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "status" "OfferAttemptStatus" NOT NULL DEFAULT 'OFFERED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "delivery_offer_attempts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "delivery_tracking_pings" (
    "id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "delivery_tracking_pings_pkey" PRIMARY KEY ("id")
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

CREATE UNIQUE INDEX "delivery_partners_user_id_key" ON "delivery_partners"("user_id");
CREATE INDEX "delivery_partners_approval_availability_idx" ON "delivery_partners"("approval_status", "availability_status");
CREATE INDEX "delivery_partners_location_gix" ON "delivery_partners" USING GIST ("current_location");

CREATE UNIQUE INDEX "delivery_assignments_order_id_key" ON "delivery_assignments"("order_id");
CREATE INDEX "delivery_assignments_partner_status_idx" ON "delivery_assignments"("partner_id", "status");
CREATE INDEX "delivery_assignments_status_expires_idx" ON "delivery_assignments"("status", "offer_expires_at");

CREATE UNIQUE INDEX "delivery_offer_attempts_order_partner_key" ON "delivery_offer_attempts"("order_id", "partner_id");
CREATE INDEX "delivery_offer_attempts_order_status_idx" ON "delivery_offer_attempts"("order_id", "status");
CREATE INDEX "delivery_tracking_pings_assignment_created_idx" ON "delivery_tracking_pings"("assignment_id", "created_at");
CREATE UNIQUE INDEX "outbox_events_event_id_key" ON "outbox_events"("event_id");
CREATE INDEX "outbox_events_published_created_idx" ON "outbox_events"("published_at", "created_at");

ALTER TABLE "delivery_assignments"
    ADD CONSTRAINT "delivery_assignments_partner_id_fkey"
    FOREIGN KEY ("partner_id") REFERENCES "delivery_partners"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
