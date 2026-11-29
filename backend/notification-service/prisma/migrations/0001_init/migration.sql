CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL_SIM', 'SMS_SIM', 'PUSH_SIM');
CREATE TYPE "DeliveryState" AS ENUM ('SENT', 'READ', 'FAILED');

CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "recipient_role" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'IN_APP',
    "event_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "metadata" JSONB,
    "status" "DeliveryState" NOT NULL DEFAULT 'SENT',
    "is_simulated" BOOLEAN NOT NULL DEFAULT true,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "processed_events" (
    "event_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "consumer_service" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id")
);

CREATE INDEX "notifications_user_created_idx" ON "notifications"("user_id", "created_at");
CREATE INDEX "notifications_user_read_idx" ON "notifications"("user_id", "read_at");
