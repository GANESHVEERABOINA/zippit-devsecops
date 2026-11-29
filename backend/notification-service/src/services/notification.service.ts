import crypto from 'node:crypto';
import type { NotificationChannel, PrismaClient } from '@prisma/client';
import { ForbiddenError, NotFoundError, type DomainEventEnvelope, type ServiceMetrics } from '../lib/infra.js';

export interface NotificationDraft {
  userId: string;
  recipientRole: string;
  channel: NotificationChannel;
  eventType: string;
  title: string;
  body: string;
  metadata?: Record<string, unknown>;
}

function mapEventToNotifications(envelope: DomainEventEnvelope): NotificationDraft[] {
  const p = envelope.payload;
  const orderId = p.orderId ? String(p.orderId) : undefined;
  const metadata = { eventId: envelope.eventId, correlationId: envelope.correlationId, ...(orderId ? { orderId } : {}) };

  switch (envelope.eventType) {
    case 'order.created':
      return p.customerId
        ? [
            {
              userId: String(p.customerId),
              recipientRole: 'CUSTOMER',
              channel: 'IN_APP',
              eventType: envelope.eventType,
              title: 'Order Placed — Waiting for Store Confirmation',
              body: 'We asked the partner store to confirm physical stock availability before payment.',
              metadata,
            },
          ]
        : [];
    case 'order.accepted':
      return p.customerId
        ? [
            {
              userId: String(p.customerId),
              recipientRole: 'CUSTOMER',
              channel: 'IN_APP',
              eventType: envelope.eventType,
              title: 'Store Confirmed Your Items',
              body: 'Stock confirmed! Complete your simulated payment within the checkout window.',
              metadata,
            },
          ]
        : [];
    case 'order.rejected':
      return p.customerId
        ? [
            {
              userId: String(p.customerId),
              recipientRole: 'CUSTOMER',
              channel: 'IN_APP',
              eventType: envelope.eventType,
              title: 'Store Unable to Fulfill Order',
              body: p.hasAlternatives
                ? 'Your inventory reservation was released. Alternative nearby stores are ready for your review.'
                : 'Your inventory reservation was released because items were unavailable.',
              metadata,
            },
          ]
        : [];
    case 'order.confirmed':
      return p.customerId
        ? [
            {
              userId: String(p.customerId),
              recipientRole: 'CUSTOMER',
              channel: 'IN_APP',
              eventType: envelope.eventType,
              title: 'Order Confirmed!',
              body: 'Payment succeeded. The store has started preparing your order.',
              metadata,
            },
          ]
        : [];
    case 'payment.failed':
      return p.customerId
        ? [
            {
              userId: String(p.customerId),
              recipientRole: 'CUSTOMER',
              channel: 'IN_APP',
              eventType: envelope.eventType,
              title: 'Payment Failed',
              body: 'Simulated payment failed and held items were released. You may retry safely.',
              metadata,
            },
          ]
        : [];
    case 'delivery.assigned':
      return p.partnerUserId
        ? [
            {
              userId: String(p.partnerUserId),
              recipientRole: 'DELIVERY_PARTNER',
              channel: 'PUSH_SIM',
              eventType: envelope.eventType,
              title: 'New Delivery Offer Near You',
              body: 'Accept within 30 seconds to lock in this delivery pickup.',
              metadata,
            },
          ]
        : [];
    case 'delivery.accepted':
      return p.customerId
        ? [
            {
              userId: String(p.customerId),
              recipientRole: 'CUSTOMER',
              channel: 'IN_APP',
              eventType: envelope.eventType,
              title: 'Delivery Partner Assigned',
              body: 'A Zippit delivery partner is heading to the store to collect your packed order.',
              metadata,
            },
          ]
        : [];
    case 'delivery.completed':
      return p.customerId
        ? [
            {
              userId: String(p.customerId),
              recipientRole: 'CUSTOMER',
              channel: 'IN_APP',
              eventType: envelope.eventType,
              title: 'Order Delivered!',
              body: 'Your order has arrived at your doorstep. Thank you for choosing Zippit!',
              metadata,
            },
          ]
        : [];
    case 'partner.approved':
      return p.userId
        ? [
            {
              userId: String(p.userId),
              recipientRole: 'DELIVERY_PARTNER',
              channel: 'EMAIL_SIM',
              eventType: envelope.eventType,
              title: 'Delivery Partner Account Approved',
              body: 'You can now go online in the Zippit Delivery Portal to receive offers.',
              metadata,
            },
          ]
        : [];
    case 'store.approved':
      return p.ownerUserId
        ? [
            {
              userId: String(p.ownerUserId),
              recipientRole: 'STORE_OWNER',
              channel: 'EMAIL_SIM',
              eventType: envelope.eventType,
              title: 'Store Partner Application Approved',
              body: 'Your store is live on Zippit Hyderabad.',
              metadata,
            },
          ]
        : [];
    default:
      return [];
  }
}

export class NotificationService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly metrics: ServiceMetrics,
    private readonly externalAdapter?: (draft: NotificationDraft) => Promise<void>,
  ) {}

  async dispatchDraft(draft: NotificationDraft) {
    let status: 'SENT' | 'FAILED' = 'SENT';
    if (this.externalAdapter && draft.channel !== 'IN_APP') {
      try {
        await this.externalAdapter(draft);
      } catch {
        status = 'FAILED';
      }
    }
    const created = await this.prisma.notification.create({
      data: {
        id: crypto.randomUUID(),
        userId: draft.userId,
        recipientRole: draft.recipientRole,
        channel: draft.channel,
        eventType: draft.eventType,
        title: draft.title,
        body: draft.body,
        metadata: (draft.metadata ?? {}) as object,
        status,
        isSimulated: true,
      },
    });
    this.metrics.notificationsSentTotal.inc({ channel: draft.channel, status });
    return created;
  }

  async handleDomainEvent(envelope: DomainEventEnvelope) {
    const seen = await this.prisma.processedEvent.findUnique({ where: { eventId: envelope.eventId } });
    if (seen) return;

    const drafts = mapEventToNotifications(envelope);
    for (const draft of drafts) {
      await this.dispatchDraft(draft);
    }

    await this.prisma.processedEvent.create({
      data: { eventId: envelope.eventId, eventType: envelope.eventType, consumerService: 'notification-service' },
    });
  }

  async listUserNotifications(userId: string, unreadOnly = false) {
    return this.prisma.notification.findMany({
      where: { userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async markRead(userId: string, notificationId: string) {
    const n = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!n) throw new NotFoundError('Notification not found');
    if (n.userId !== userId) throw new ForbiddenError('Cannot modify another user notification');
    return this.prisma.notification.update({
      where: { id: notificationId },
      data: { status: 'READ', readAt: n.readAt ?? new Date() },
    });
  }

  async markAllRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { status: 'READ', readAt: new Date() },
    });
    return { updatedCount: result.count };
  }
}
