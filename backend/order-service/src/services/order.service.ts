import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { OrderStatus, PrismaClient } from '@prisma/client';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError, type DomainEventEnvelope, type ServiceMetrics } from '../lib/infra.js';
import type { OrderClients } from './clients.js';

const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING_STORE_CONFIRMATION: ['STORE_ACCEPTED', 'CANCELLED'],
  STORE_ACCEPTED: ['PAYMENT_PENDING', 'CANCELLED'],
  PAYMENT_PENDING: ['CONFIRMED', 'PAYMENT_FAILED', 'CANCELLED'],
  PAYMENT_FAILED: ['PAYMENT_PENDING', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'REFUND_PENDING', 'CANCELLED'],
  PREPARING: ['READY_FOR_PICKUP', 'REFUND_PENDING'],
  READY_FOR_PICKUP: ['AWAITING_DELIVERY_PARTNER'],
  AWAITING_DELIVERY_PARTNER: ['PARTNER_ASSIGNED', 'REFUND_PENDING'],
  PARTNER_ASSIGNED: ['PICKED_UP'],
  PICKED_UP: ['OUT_FOR_DELIVERY'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
  REFUND_PENDING: ['REFUNDED'],
  REFUNDED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export class OrderService {
  private readonly streamEmitter = new EventEmitter();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly clients: OrderClients,
    private readonly metrics: ServiceMetrics,
    private readonly storeConfirmationTimeoutSec: number,
  ) {
    this.streamEmitter.setMaxListeners(250);
  }

  subscribeCustomer(customerId: string, listener: (payload: Record<string, unknown>) => void): () => void {
    const ch = `customer:${customerId}`;
    this.streamEmitter.on(ch, listener);
    return () => this.streamEmitter.off(ch, listener);
  }

  subscribeStoreOwner(ownerUserId: string, listener: (payload: Record<string, unknown>) => void): () => void {
    const ch = `owner:${ownerUserId}`;
    this.streamEmitter.on(ch, listener);
    return () => this.streamEmitter.off(ch, listener);
  }

  subscribeAdmin(listener: (payload: Record<string, unknown>) => void): () => void {
    const ch = 'admin:all';
    this.streamEmitter.on(ch, listener);
    return () => this.streamEmitter.off(ch, listener);
  }

  private emitOrderUpdate(
    order: { id: string; customerId: string; storeOwnerUserId: string; status: OrderStatus; storeId?: string },
    eventType: string,
  ) {
    const payload = {
      type: eventType,
      orderId: order.id,
      status: order.status,
      storeId: order.storeId,
      timestamp: new Date().toISOString(),
    };
    this.streamEmitter.emit(`customer:${order.customerId}`, payload);
    this.streamEmitter.emit(`owner:${order.storeOwnerUserId}`, payload);
    this.streamEmitter.emit('admin:all', payload);
  }

  private assertTransition(from: OrderStatus, to: OrderStatus) {
    if (!canTransition(from, to)) {
      throw new ConflictError(`Invalid order state transition from ${from} to ${to}`, 'INVALID_ORDER_TRANSITION');
    }
  }

  async rankEligibleStores(lat: number, lng: number, productQuantities: Record<string, number>, corrId: string) {
    const nearby = await this.clients.findNearbyStores(lat, lng, corrId);
    if (nearby.length === 0) return [];
    const productIds = Object.keys(productQuantities);
    const candidateIds = nearby.map((s) => s.id);
    const altQuotes = await this.clients.findAlternativeStores(productIds, productQuantities, '00000000-0000-0000-0000-000000000000', candidateIds, corrId);
    const allListingIds = altQuotes.flatMap((q) => q.items.map((i) => i.listingId));
    const stock = allListingIds.length > 0 ? await this.clients.checkInventoryBatch(allListingIds, corrId) : [];
    const availByListing = new Map(stock.map((s) => [s.listingId, s.availableQty]));
    const storeById = new Map(nearby.map((s) => [s.id, s]));

    const eligible = altQuotes
      .filter((q) => q.items.every((it) => (availByListing.get(it.listingId) ?? 0) >= it.quantity))
      .map((q) => {
        const s = storeById.get(q.storeId)!;
        const distScore = Math.max(0, 1 - s.straightLineDistanceKm / 5);
        const minSubtotal = Math.min(...altQuotes.map((x) => x.subtotalPaise));
        const priceScore = minSubtotal > 0 ? minSubtotal / q.subtotalPaise : 1;
        const compositeScore = Math.round((0.45 * priceScore + 0.35 * distScore + 0.2 * s.fulfillmentScore) * 1000) / 1000;
        return {
          storeId: q.storeId,
          storeName: q.storeName,
          straightLineDistanceKm: s.straightLineDistanceKm,
          avgPrepMinutes: s.avgPrepMinutes,
          subtotalPaise: q.subtotalPaise,
          compositeScore,
          items: q.items,
        };
      })
      .sort((a, b) => b.compositeScore - a.compositeScore);

    return eligible;
  }

  async createOrder(
    customerId: string,
    idempotencyKey: string,
    input: {
      storeId: string;
      deliveryAddressId?: string;
      deliveryLabel: string;
      deliveryArea: string;
      deliveryAddressLine: string;
      deliveryLat: number;
      deliveryLng: number;
      items: Array<{ listingId: string; quantity: number }>;
    },
    correlationId: string,
  ) {
    const existing = await this.prisma.order.findUnique({ where: { idempotencyKey }, include: { items: true, history: true } });
    if (existing) {
      return { order: existing, idempotentReplay: true };
    }

    const serviceability = await this.clients.checkStoreServiceability(input.storeId, input.deliveryLat, input.deliveryLng, correlationId);
    if (!serviceability.serviceable) {
      throw new ConflictError(`Store cannot service this location (${serviceability.reason})`, serviceability.reason);
    }

    const quote = await this.clients.quoteCatalog(input.storeId, input.items, correlationId);
    if (!quote.allFound) {
      throw new ValidationError('One or more items do not belong to the selected store or are unlisted');
    }

    const validItems = quote.quotedItems.filter((q): q is Extract<typeof q, { found: true }> => q.found);
    const fees = await this.clients.quoteFees(quote.subtotalPaise, correlationId);
    const orderId = crypto.randomUUID();
    const orderNumber = `ZPT-${Date.now().toString(36).toUpperCase()}-${orderId.slice(0, 4).toUpperCase()}`;

    const { reservationId } = await this.clients.reserveInventory(
      orderId,
      input.storeId,
      validItems.map((i) => ({ listingId: i.listingId, quantity: i.quantity })),
      this.storeConfirmationTimeoutSec,
      correlationId,
    );

    try {
      const expiresAt = new Date(Date.now() + this.storeConfirmationTimeoutSec * 1000);
      const created = await this.prisma.$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            id: orderId,
            orderNumber,
            customerId,
            storeId: input.storeId,
            storeOwnerUserId: serviceability.store.ownerUserId,
            storeName: serviceability.store.name,
            deliveryAddressId: input.deliveryAddressId ?? null,
            deliveryLabel: input.deliveryLabel,
            deliveryArea: input.deliveryArea,
            deliveryAddressLine: input.deliveryAddressLine,
            deliveryLat: input.deliveryLat,
            deliveryLng: input.deliveryLng,
            pickupLat: serviceability.store.latitude,
            pickupLng: serviceability.store.longitude,
            status: 'PENDING_STORE_CONFIRMATION',
            subtotalPaise: quote.subtotalPaise,
            deliveryChargePaise: fees.deliveryChargePaise,
            platformFeePaise: fees.platformFeePaise,
            totalPaise: fees.customerTotalPaise,
            reservationId,
            confirmationExpiresAt: expiresAt,
            idempotencyKey,
            items: {
              create: validItems.map((it) => ({
                id: crypto.randomUUID(),
                listingId: it.listingId,
                productId: it.productId,
                productName: it.productName,
                unitLabel: it.unitLabel,
                unitPricePaise: it.unitPricePaise,
                quantity: it.quantity,
                lineTotalPaise: it.lineTotalPaise,
              })),
            },
            history: {
              create: {
                id: crypto.randomUUID(),
                fromStatus: null,
                toStatus: 'PENDING_STORE_CONFIRMATION',
                actorRole: 'CUSTOMER',
                actorId: customerId,
                note: 'Order placed; awaiting store physical stock confirmation',
              },
            },
          },
          include: { items: true, history: true },
        });
        await tx.outboxEvent.create({
          data: {
            id: crypto.randomUUID(),
            eventId: crypto.randomUUID(),
            eventType: 'order.created',
            eventVersion: '1.0',
            correlationId,
            payload: { orderId: order.id, customerId, storeId: order.storeId, totalPaise: order.totalPaise },
          },
        });
        return order;
      });

      this.metrics.ordersProcessedTotal.inc({ status: 'PENDING_STORE_CONFIRMATION' });
      await this.clients.clearCart(customerId, correlationId);
      this.emitOrderUpdate(created, 'order.created');
      return { order: created, idempotentReplay: false };
    } catch (err) {
      await this.clients.releaseInventory(orderId, 'ORDER_CREATION_FAILED', correlationId).catch(() => {});
      throw err;
    }
  }

  async storeConfirmOrder(ownerUserId: string, orderId: string, correlationId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.storeOwnerUserId !== ownerUserId) throw new ForbiddenError('Cannot confirm another store order');
    if (order.confirmationExpiresAt.getTime() < Date.now()) {
      throw new ConflictError('Store confirmation deadline expired', 'CONFIRMATION_EXPIRED');
    }
    this.assertTransition(order.status, 'STORE_ACCEPTED');

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: orderId }, data: { status: 'STORE_ACCEPTED' } });
      await tx.orderStateHistory.create({ data: { id: crypto.randomUUID(), orderId, fromStatus: order.status, toStatus: 'STORE_ACCEPTED', actorRole: 'STORE_OWNER', actorId: ownerUserId, note: 'Physical stock confirmed by store' } });
      const paymentPending = await tx.order.update({ where: { id: orderId }, data: { status: 'PAYMENT_PENDING' }, include: { items: true, history: true } });
      await tx.orderStateHistory.create({ data: { id: crypto.randomUUID(), orderId, fromStatus: 'STORE_ACCEPTED', toStatus: 'PAYMENT_PENDING', actorRole: 'SYSTEM', note: 'Ready for customer simulated payment' } });
      await tx.outboxEvent.create({ data: { id: crypto.randomUUID(), eventId: crypto.randomUUID(), eventType: 'order.accepted', eventVersion: '1.0', correlationId, payload: { orderId, customerId: order.customerId, storeId: order.storeId } } });
      return paymentPending;
    });
    this.metrics.ordersProcessedTotal.inc({ status: 'PAYMENT_PENDING' });
    this.emitOrderUpdate(updated, 'order.accepted');
    return updated;
  }

  async storeRejectOrder(ownerUserId: string, orderId: string, reason: string, correlationId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.storeOwnerUserId !== ownerUserId) throw new ForbiddenError('Cannot reject another store order');
    this.assertTransition(order.status, 'CANCELLED');

    await this.clients.releaseInventory(orderId, `STORE_REJECTED: ${reason}`, correlationId);

    const nearby = await this.clients.findNearbyStores(order.deliveryLat, order.deliveryLng, correlationId);
    const quantities: Record<string, number> = {};
    for (const it of order.items) quantities[it.productId] = (quantities[it.productId] ?? 0) + it.quantity;
    const rawAlts = await this.clients.findAlternativeStores(Object.keys(quantities), quantities, order.storeId, nearby.map((s) => s.id), correlationId).catch(() => []);
    const altListingIds = rawAlts.flatMap((a) => a.items.map((i) => i.listingId));
    const stock = altListingIds.length > 0 ? await this.clients.checkInventoryBatch(altListingIds, correlationId).catch(() => []) : [];
    const availMap = new Map(stock.map((s) => [s.listingId, s.availableQty]));
    const eligibleAlts = rawAlts.filter((a) => a.items.every((it) => (availMap.get(it.listingId) ?? 0) >= it.quantity)).map((a) => ({
      ...a,
      deliveryChargePaise: order.deliveryChargePaise,
      platformFeePaise: order.platformFeePaise,
      totalPaise: a.subtotalPaise + order.deliveryChargePaise + order.platformFeePaise,
      priceDeltaPaise: a.subtotalPaise - order.subtotalPaise,
    }));

    const updated = await this.prisma.$transaction(async (tx) => {
      const o = await tx.order.update({
        where: { id: orderId },
        data: { status: 'CANCELLED', rejectionReason: reason, alternativeOptions: eligibleAlts as unknown as object },
        include: { items: true, history: true },
      });
      await tx.orderStateHistory.create({ data: { id: crypto.randomUUID(), orderId, fromStatus: order.status, toStatus: 'CANCELLED', actorRole: 'STORE_OWNER', actorId: ownerUserId, note: reason } });
      await tx.outboxEvent.create({ data: { id: crypto.randomUUID(), eventId: crypto.randomUUID(), eventType: 'order.rejected', eventVersion: '1.0', correlationId, payload: { orderId, storeId: order.storeId, customerId: order.customerId, reason, hasAlternatives: eligibleAlts.length > 0 } } });
      return o;
    });
    this.metrics.ordersProcessedTotal.inc({ status: 'CANCELLED' });
    this.emitOrderUpdate(updated, 'order.rejected');
    return { order: updated, alternatives: eligibleAlts };
  }

  async confirmAlternativeStore(customerId: string, originalOrderId: string, newStoreId: string, expectedTotalPaise: number, idempotencyKey: string, correlationId: string) {
    const original = await this.prisma.order.findUnique({ where: { id: originalOrderId }, include: { items: true } });
    if (!original) throw new NotFoundError('Original order not found');
    if (original.customerId !== customerId) throw new ForbiddenError('Cannot access another customer order');
    const alts = (original.alternativeOptions as Array<{ storeId: string; totalPaise: number; items: Array<{ listingId: string; quantity: number }> }> | null) ?? [];
    const chosen = alts.find((a) => a.storeId === newStoreId);
    if (!chosen) throw new ConflictError('Selected alternative store is no longer available for this order');
    if (chosen.totalPaise !== expectedTotalPaise) {
      throw new ConflictError(`Customer confirmation required for changed total (${chosen.totalPaise} paise vs expected ${expectedTotalPaise} paise)`, 'PRICE_CONFIRMATION_MISMATCH');
    }
    return this.createOrder(customerId, idempotencyKey, {
      storeId: chosen.storeId,
      deliveryAddressId: original.deliveryAddressId ?? undefined,
      deliveryLabel: original.deliveryLabel,
      deliveryArea: original.deliveryArea,
      deliveryAddressLine: original.deliveryAddressLine,
      deliveryLat: original.deliveryLat,
      deliveryLng: original.deliveryLng,
      items: chosen.items.map((i) => ({ listingId: i.listingId, quantity: i.quantity })),
    }, correlationId);
  }

  async payOrder(customerId: string, orderId: string, method: 'UPI_SIM' | 'CARD_SIM' | 'COD_SIM', idempotencyKey: string, simulateOutcome: 'SUCCESS' | 'FAIL', correlationId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.customerId !== customerId) throw new ForbiddenError('Cannot pay for another customer order');
    if (order.status !== 'PAYMENT_PENDING' && order.status !== 'PAYMENT_FAILED') {
      throw new ConflictError(`Order in status ${order.status} is not awaiting payment`, 'INVALID_ORDER_STATE');
    }

    const payRes = await this.clients.simulatePayment({
      orderId: order.id,
      customerId: order.customerId,
      storeId: order.storeId,
      storeOwnerUserId: order.storeOwnerUserId,
      subtotalPaise: order.subtotalPaise,
      method,
      idempotencyKey,
      simulateOutcome,
    }, correlationId);

    if (payRes.status === 'SUCCEEDED') {
      const updated = await this.prisma.$transaction(async (tx) => {
        const o = await tx.order.update({ where: { id: order.id }, data: { status: 'CONFIRMED', paymentMethod: method }, include: { items: true, history: true } });
        await tx.orderStateHistory.create({ data: { id: crypto.randomUUID(), orderId: order.id, fromStatus: order.status, toStatus: 'CONFIRMED', actorRole: 'SYSTEM', note: `Simulated ${method} payment succeeded` } });
        await tx.outboxEvent.create({ data: { id: crypto.randomUUID(), eventId: crypto.randomUUID(), eventType: 'order.confirmed', eventVersion: '1.0', correlationId, payload: { orderId: order.id, customerId: order.customerId, storeId: order.storeId, totalPaise: order.totalPaise } } });
        return o;
      });
      this.metrics.ordersProcessedTotal.inc({ status: 'CONFIRMED' });
      this.emitOrderUpdate(updated, 'order.confirmed');
      return updated;
    }

    await this.clients.releaseInventory(order.id, 'PAYMENT_FAILED', correlationId);
    const failed = await this.prisma.$transaction(async (tx) => {
      const o = await tx.order.update({ where: { id: order.id }, data: { status: 'PAYMENT_FAILED', paymentMethod: method }, include: { items: true, history: true } });
      await tx.orderStateHistory.create({ data: { id: crypto.randomUUID(), orderId: order.id, fromStatus: order.status, toStatus: 'PAYMENT_FAILED', actorRole: 'SYSTEM', note: payRes.failureReason ?? 'Simulated payment failed' } });
      return o;
    });
    this.metrics.ordersProcessedTotal.inc({ status: 'PAYMENT_FAILED' });
    return failed;
  }

  async storeAdvanceFulfillment(ownerUserId: string, orderId: string, nextStatus: 'PREPARING' | 'READY_FOR_PICKUP', correlationId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.storeOwnerUserId !== ownerUserId) throw new ForbiddenError('Cannot modify another store order');
    this.assertTransition(order.status, nextStatus);

    if (nextStatus === 'PREPARING') {
      await this.clients.commitInventory(order.id, correlationId);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const o = await tx.order.update({
        where: { id: order.id },
        data: { status: nextStatus === 'READY_FOR_PICKUP' ? 'AWAITING_DELIVERY_PARTNER' : 'PREPARING' },
        include: { items: true, history: true },
      });
      await tx.orderStateHistory.create({ data: { id: crypto.randomUUID(), orderId: order.id, fromStatus: order.status, toStatus: nextStatus, actorRole: 'STORE_OWNER', actorId: ownerUserId } });
      if (nextStatus === 'READY_FOR_PICKUP') {
        await tx.orderStateHistory.create({ data: { id: crypto.randomUUID(), orderId: order.id, fromStatus: 'READY_FOR_PICKUP', toStatus: 'AWAITING_DELIVERY_PARTNER', actorRole: 'SYSTEM', note: 'Ready for pickup; dispatching delivery partner' } });
        await tx.outboxEvent.create({
          data: {
            id: crypto.randomUUID(),
            eventId: crypto.randomUUID(),
            eventType: 'order.ready_for_pickup',
            eventVersion: '1.0',
            correlationId,
            payload: {
              orderId: order.id,
              orderNumber: order.orderNumber,
              storeId: order.storeId,
              storeName: order.storeName,
              pickupLat: order.pickupLat,
              pickupLng: order.pickupLng,
              customerId: order.customerId,
              deliveryAddressId: order.deliveryAddressId,
              deliveryLabel: order.deliveryLabel,
              deliveryArea: order.deliveryArea,
              deliveryAddressLine: order.deliveryAddressLine,
              deliveryLat: order.deliveryLat,
              deliveryLng: order.deliveryLng,
            },
          },
        });
      }
      return o;
    });
    this.metrics.ordersProcessedTotal.inc({ status: nextStatus });
    this.emitOrderUpdate(updated, `order.${nextStatus.toLowerCase()}`);
    return updated;
  }

  async cancelOrder(customerId: string, orderId: string, reason: string, correlationId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.customerId !== customerId) throw new ForbiddenError('Cannot cancel another customer order');
    const wasPaid = ['CONFIRMED', 'PREPARING', 'AWAITING_DELIVERY_PARTNER'].includes(order.status);
    const targetStatus: OrderStatus = wasPaid ? 'REFUND_PENDING' : 'CANCELLED';
    this.assertTransition(order.status, targetStatus);

    await this.clients.releaseInventory(order.id, `CUSTOMER_CANCELLED: ${reason}`, correlationId);
    if (wasPaid) {
      await this.clients.refundPayment(order.id, reason, correlationId).catch(() => {});
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const finalStatus: OrderStatus = wasPaid ? 'REFUNDED' : 'CANCELLED';
      const o = await tx.order.update({ where: { id: order.id }, data: { status: finalStatus, rejectionReason: reason }, include: { items: true, history: true } });
      await tx.orderStateHistory.create({ data: { id: crypto.randomUUID(), orderId: order.id, fromStatus: order.status, toStatus: finalStatus, actorRole: 'CUSTOMER', actorId: customerId, note: reason } });
      await tx.outboxEvent.create({ data: { id: crypto.randomUUID(), eventId: crypto.randomUUID(), eventType: 'order.cancelled', eventVersion: '1.0', correlationId, payload: { orderId: order.id, cancelledBy: 'CUSTOMER', reason, refundRequired: wasPaid } } });
      return o;
    });
    this.emitOrderUpdate(updated, 'order.cancelled');
    return updated;
  }

  async handleDomainEvent(envelope: DomainEventEnvelope) {
    const seen = await this.prisma.processedEvent.findUnique({ where: { eventId: envelope.eventId } });
    if (seen) return;

    const orderId = String(envelope.payload.orderId ?? '');
    if (orderId) {
      const order = await this.prisma.order.findUnique({ where: { id: orderId } });
      if (order) {
        let nextStatus: OrderStatus | null = null;
        if (envelope.eventType === 'delivery.accepted' && canTransition(order.status, 'PARTNER_ASSIGNED')) nextStatus = 'PARTNER_ASSIGNED';
        else if (envelope.eventType === 'delivery.picked_up' && canTransition(order.status, 'PICKED_UP')) nextStatus = 'PICKED_UP';
        else if (envelope.eventType === 'delivery.status_updated' && envelope.payload.status === 'OUT_FOR_DELIVERY' && canTransition(order.status, 'OUT_FOR_DELIVERY')) nextStatus = 'OUT_FOR_DELIVERY';
        else if (envelope.eventType === 'delivery.completed' && canTransition(order.status, 'DELIVERED')) nextStatus = 'DELIVERED';
        else if (envelope.eventType === 'payment.refunded' && canTransition(order.status, 'REFUNDED')) nextStatus = 'REFUNDED';

        if (nextStatus) {
          const synced = await this.prisma.order.update({
            where: { id: orderId },
            data: {
              status: nextStatus,
              ...(envelope.payload.partnerId ? { assignedPartnerId: String(envelope.payload.partnerId) } : {}),
            },
          });
          await this.prisma.orderStateHistory.create({
            data: { id: crypto.randomUUID(), orderId, fromStatus: order.status, toStatus: nextStatus, actorRole: 'SYSTEM', note: `Event: ${envelope.eventType}` },
          });
          this.emitOrderUpdate(synced, envelope.eventType);
        }
      }
    }

    await this.prisma.processedEvent.create({
      data: { eventId: envelope.eventId, eventType: envelope.eventType, consumerService: 'order-service' },
    });
  }

  async sweepExpiredConfirmations(now = new Date()): Promise<number> {
    const expired = await this.prisma.order.findMany({
      where: { status: 'PENDING_STORE_CONFIRMATION', confirmationExpiresAt: { lt: now } },
      take: 25,
    });
    let count = 0;
    for (const o of expired) {
      const corrId = crypto.randomUUID();
      await this.clients.releaseInventory(o.id, 'CONFIRMATION_TIMEOUT', corrId).catch(() => {});
      await this.prisma.order.update({ where: { id: o.id }, data: { status: 'CANCELLED', rejectionReason: 'Store confirmation timed out' } });
      await this.prisma.orderStateHistory.create({ data: { id: crypto.randomUUID(), orderId: o.id, fromStatus: 'PENDING_STORE_CONFIRMATION', toStatus: 'CANCELLED', actorRole: 'SYSTEM', note: '120s store confirmation timeout' } });
      count += 1;
    }
    return count;
  }

  async listCustomerOrders(customerId: string) {
    return this.prisma.order.findMany({ where: { customerId }, include: { items: true, history: true }, orderBy: { createdAt: 'desc' } });
  }

  async getCustomerOrder(customerId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: { items: true, history: true } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.customerId !== customerId) throw new ForbiddenError('Cannot access another customer order');
    return order;
  }

  async listStoreOrders(ownerUserId: string) {
    return this.prisma.order.findMany({ where: { storeOwnerUserId: ownerUserId }, include: { items: true, history: true }, orderBy: { createdAt: 'desc' } });
  }

  async listStoreOrdersFiltered(
    ownerUserId: string,
    opts?: {
      storeId?: string;
      status?: OrderStatus;
      q?: string;
      sort?: 'newest' | 'oldest' | 'highest_total';
      page?: number;
      limit?: number;
    },
  ) {
    const all = await this.prisma.order.findMany({
      where: {
        storeOwnerUserId: ownerUserId,
        ...(opts?.storeId ? { storeId: opts.storeId } : {}),
      },
      include: { items: true, history: true },
      orderBy: { createdAt: 'desc' },
    });

    const statusCounts: Record<string, number> = { all: all.length };
    for (const o of all) {
      statusCounts[o.status] = (statusCounts[o.status] ?? 0) + 1;
    }

    const q = opts?.q?.trim().toLowerCase();
    let filtered = all.filter((o) => {
      if (opts?.status && o.status !== opts.status) return false;
      if (q) {
        const hay = `${o.orderNumber} ${o.deliveryArea} ${o.deliveryLabel} ${o.deliveryAddressLine} ${o.items.map((i) => i.productName).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (opts?.sort === 'oldest') {
      filtered = [...filtered].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    } else if (opts?.sort === 'highest_total') {
      filtered = [...filtered].sort((a, b) => b.totalPaise - a.totalPaise);
    }

    const total = filtered.length;
    const limit = opts?.limit && opts.limit > 0 ? Math.min(opts.limit, 100) : Math.max(total, 50);
    const page = opts?.page && opts.page > 0 ? opts.page : 1;
    const start = (page - 1) * limit;
    const orders = filtered.slice(start, start + limit);

    return { orders, total, page, limit, statusCounts };
  }

  async adminListOrders(status?: OrderStatus) {
    return this.prisma.order.findMany({ where: status ? { status } : {}, include: { items: true }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  async adminListOrdersFiltered(opts?: { status?: OrderStatus; q?: string; page?: number; limit?: number }) {
    const all = await this.prisma.order.findMany({
      where: opts?.status ? { status: opts.status } : {},
      include: { items: true },
      orderBy: { createdAt: 'desc' },
      take: 250,
    });
    const q = opts?.q?.trim().toLowerCase();
    const filtered = q
      ? all.filter((o) => `${o.orderNumber} ${o.storeName} ${o.deliveryArea} ${o.status}`.toLowerCase().includes(q))
      : all;
    const total = filtered.length;
    const limit = opts?.limit && opts.limit > 0 ? Math.min(opts.limit, 100) : Math.max(total, 50);
    const page = opts?.page && opts.page > 0 ? opts.page : 1;
    const start = (page - 1) * limit;
    return { orders: filtered.slice(start, start + limit), total, page, limit };
  }

  async getOrderForInternal(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!order) throw new NotFoundError('Order not found');
    return order;
  }
}
