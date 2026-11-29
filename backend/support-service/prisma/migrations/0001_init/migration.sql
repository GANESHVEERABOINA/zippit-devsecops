CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');
CREATE TYPE "TicketPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');
CREATE TYPE "DisputeCategory" AS ENUM ('MISSING_ITEM', 'DAMAGED_GOODS', 'WRONG_ITEM', 'DELAYED_DELIVERY', 'PAYMENT_ISSUE');
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED_REFUND_APPROVED', 'REJECTED');

CREATE TABLE "order_feedback" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "store_rating" INTEGER NOT NULL,
    "delivery_rating" INTEGER NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_feedback_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "support_tickets" (
    "id" UUID NOT NULL,
    "ticket_number" TEXT NOT NULL,
    "requester_id" UUID NOT NULL,
    "requester_role" TEXT NOT NULL,
    "order_id" UUID,
    "category" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" "TicketPriority" NOT NULL DEFAULT 'MEDIUM',
    "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
    "resolution_note" TEXT,
    "assigned_admin_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "order_disputes" (
    "id" UUID NOT NULL,
    "dispute_number" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "raised_by_id" UUID NOT NULL,
    "raised_by_role" TEXT NOT NULL,
    "store_id" UUID NOT NULL,
    "category" "DisputeCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "requested_refund_paise" INTEGER NOT NULL DEFAULT 0,
    "approved_refund_paise" INTEGER NOT NULL DEFAULT 0,
    "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN',
    "resolution_note" TEXT,
    "reviewed_by_admin_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "order_disputes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "support_audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "actor_role" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "support_audit_logs_pkey" PRIMARY KEY ("id")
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

CREATE UNIQUE INDEX "order_feedback_order_id_key" ON "order_feedback"("order_id");
CREATE INDEX "order_feedback_store_created_idx" ON "order_feedback"("store_id", "created_at");
CREATE INDEX "order_feedback_customer_created_idx" ON "order_feedback"("customer_id", "created_at");
CREATE UNIQUE INDEX "support_tickets_ticket_number_key" ON "support_tickets"("ticket_number");
CREATE INDEX "support_tickets_requester_created_idx" ON "support_tickets"("requester_id", "created_at");
CREATE INDEX "support_tickets_status_priority_idx" ON "support_tickets"("status", "priority");
CREATE UNIQUE INDEX "order_disputes_dispute_number_key" ON "order_disputes"("dispute_number");
CREATE INDEX "order_disputes_raised_by_created_idx" ON "order_disputes"("raised_by_id", "created_at");
CREATE INDEX "order_disputes_status_created_idx" ON "order_disputes"("status", "created_at");
CREATE INDEX "support_audit_logs_target_idx" ON "support_audit_logs"("target_type", "target_id");
CREATE UNIQUE INDEX "outbox_events_event_id_key" ON "outbox_events"("event_id");
CREATE INDEX "outbox_events_published_created_idx" ON "outbox_events"("published_at", "created_at");
