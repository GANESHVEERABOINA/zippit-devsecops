import crypto from 'node:crypto';
import type { AdjustmentType, AvailabilityStatus, PrismaClient } from '@prisma/client';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError, type ServiceMetrics } from '../lib/infra.js';

export function computeAvailability(onHandQty: number, reservedQty: number, threshold: number): AvailabilityStatus {
  const available = onHandQty - reservedQty;
  if (available <= 0) return 'OUT_OF_STOCK';
  if (available <= threshold) return 'LOW_STOCK';
  return 'IN_STOCK';
}

export class InventoryService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly metrics: ServiceMetrics,
    private readonly defaultTtlSeconds: number,
  ) {}

  async getPublicAvailability(listingIds: string[]) {
    const rows = await this.prisma.inventoryItem.findMany({
      where: { listingId: { in: listingIds } },
    });
    return rows.map((r) => ({
      listingId: r.listingId,
      storeId: r.storeId,
      availableQty: Math.max(0, r.onHandQty - r.reservedQty),
      availabilityStatus: r.availabilityStatus,
      stockStatus: r.availabilityStatus,
    }));
  }

  async listStoreInventory(ownerUserId: string, storeId?: string) {
    const rows = await this.prisma.inventoryItem.findMany({
      where: { ownerUserId, ...(storeId ? { storeId } : {}) },
      orderBy: [{ availabilityStatus: 'desc' }, { updatedAt: 'desc' }],
    });
    return rows.map((r) => ({ ...r, availableQty: Math.max(0, r.onHandQty - r.reservedQty) }));
  }

  async adjustStock(
    ownerUserId: string,
    listingId: string,
    input: { type: AdjustmentType; quantityDelta: number; reason: string; newPhysicalOnHand?: number },
    correlationId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.findUnique({ where: { listingId } });
      if (!item) throw new NotFoundError('Inventory record not found');
      if (item.ownerUserId !== ownerUserId) throw new ForbiddenError('Cannot modify another store inventory');

      const nextOnHand =
        input.type === 'PHYSICAL_RECONCILIATION' && input.newPhysicalOnHand !== undefined
          ? input.newPhysicalOnHand
          : item.onHandQty + input.quantityDelta;

      if (nextOnHand < 0 || nextOnHand < item.reservedQty) {
        throw new ConflictError(
          `Cannot reduce on-hand stock below active reserved quantity (${item.reservedQty})`,
          'INSUFFICIENT_UNRESERVED_STOCK',
        );
      }

      const delta = nextOnHand - item.onHandQty;
      const availabilityStatus = computeAvailability(nextOnHand, item.reservedQty, item.lowStockThreshold);

      const updated = await tx.inventoryItem.update({
        where: { id: item.id },
        data: { onHandQty: nextOnHand, availabilityStatus },
      });
      const adjustment = await tx.inventoryAdjustment.create({
        data: {
          id: crypto.randomUUID(),
          inventoryItemId: item.id,
          storeId: item.storeId,
          actorUserId: ownerUserId,
          type: input.type,
          quantityDelta: delta,
          previousOnHand: item.onHandQty,
          newOnHand: nextOnHand,
          reason: input.reason,
        },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: 'inventory.updated',
          eventVersion: '1.0',
          correlationId,
          payload: {
            storeId: item.storeId,
            listingId: item.listingId,
            availableQty: nextOnHand - item.reservedQty,
            lowStock: availabilityStatus === 'LOW_STOCK',
          },
        },
      });
      return { item: { ...updated, availableQty: nextOnHand - item.reservedQty }, adjustment };
    });
  }

  async initializeListingStock(input: {
    storeId: string;
    ownerUserId: string;
    listingId: string;
    productId: string;
    onHandQty: number;
    lowStockThreshold?: number;
  }) {
    if (input.onHandQty < 0) throw new ValidationError('Initial stock cannot be negative');
    const threshold = input.lowStockThreshold ?? 5;
    return this.prisma.inventoryItem.upsert({
      where: { listingId: input.listingId },
      update: { onHandQty: input.onHandQty, lowStockThreshold: threshold, availabilityStatus: computeAvailability(input.onHandQty, 0, threshold) },
      create: {
        id: crypto.randomUUID(),
        storeId: input.storeId,
        ownerUserId: input.ownerUserId,
        listingId: input.listingId,
        productId: input.productId,
        onHandQty: input.onHandQty,
        reservedQty: 0,
        lowStockThreshold: threshold,
        availabilityStatus: computeAvailability(input.onHandQty, 0, threshold),
      },
    });
  }

  async reserveForOrder(
    input: {
      orderId: string;
      storeId: string;
      ttlSeconds?: number;
      items: Array<{ listingId: string; quantity: number }>;
    },
    correlationId: string,
  ) {
    // Deterministic sorting prevents multi-row deadlocks under concurrent checkouts
    const sortedItems = [...input.items].sort((a, b) => a.listingId.localeCompare(b.listingId));
    const ttl = input.ttlSeconds ?? this.defaultTtlSeconds;

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.inventoryReservation.findUnique({
        where: { orderId: input.orderId },
        include: { items: true },
      });
      if (existing) {
        return { reservation: existing, idempotentReplay: true };
      }

      const shortages: Array<{ listingId: string; requested: number; available: number }> = [];
      const loaded = new Map<string, Awaited<ReturnType<typeof tx.inventoryItem.findUnique>>>();

      for (const reqItem of sortedItems) {
        const inv = await tx.inventoryItem.findUnique({ where: { listingId: reqItem.listingId } });
        const available = inv && inv.storeId === input.storeId ? inv.onHandQty - inv.reservedQty : 0;
        if (!inv || inv.storeId !== input.storeId || available < reqItem.quantity) {
          shortages.push({ listingId: reqItem.listingId, requested: reqItem.quantity, available: Math.max(0, available) });
        } else {
          loaded.set(reqItem.listingId, inv);
        }
      }

      if (shortages.length > 0) {
        this.metrics.reservationFailuresTotal.inc({ reason: 'insufficient_stock' });
        await tx.outboxEvent.create({
          data: {
            id: crypto.randomUUID(),
            eventId: crypto.randomUUID(),
            eventType: 'inventory.reservation_failed',
            eventVersion: '1.0',
            correlationId,
            payload: { orderId: input.orderId, storeId: input.storeId, shortages },
          },
        });
        throw new ConflictError('One or more items lack available stock at this store', 'INSUFFICIENT_STOCK', { shortages });
      }

      for (const reqItem of sortedItems) {
        const inv = loaded.get(reqItem.listingId)!;
        const nextReserved = inv.reservedQty + reqItem.quantity;
        await tx.inventoryItem.update({
          where: { id: inv.id },
          data: {
            reservedQty: nextReserved,
            availabilityStatus: computeAvailability(inv.onHandQty, nextReserved, inv.lowStockThreshold),
          },
        });
      }

      const expiresAt = new Date(Date.now() + ttl * 1000);
      const reservation = await tx.inventoryReservation.create({
        data: {
          id: crypto.randomUUID(),
          orderId: input.orderId,
          storeId: input.storeId,
          status: 'ACTIVE',
          expiresAt,
          items: {
            create: sortedItems.map((it) => ({
              id: crypto.randomUUID(),
              listingId: it.listingId,
              quantity: it.quantity,
            })),
          },
        },
        include: { items: true },
      });

      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: 'inventory.reserved',
          eventVersion: '1.0',
          correlationId,
          payload: { orderId: input.orderId, reservationId: reservation.id, storeId: input.storeId, expiresAt: expiresAt.toISOString() },
        },
      });

      return { reservation, idempotentReplay: false };
    });
  }

  async commitReservation(orderId: string, correlationId: string) {
    return this.prisma.$transaction(async (tx) => {
      const reservation = await tx.inventoryReservation.findUnique({
        where: { orderId },
        include: { items: true },
      });
      if (!reservation) throw new NotFoundError('Reservation not found');
      if (reservation.status === 'COMMITTED') {
        // Prevent double deduction on duplicate commit calls
        return { reservation, alreadyCommitted: true };
      }
      if (reservation.status !== 'ACTIVE') {
        throw new ConflictError(`Cannot commit reservation in status ${reservation.status}`, 'INVALID_RESERVATION_STATE');
      }

      for (const item of reservation.items) {
        const inv = await tx.inventoryItem.findUnique({ where: { listingId: item.listingId } });
        if (!inv) continue;
        const nextOnHand = Math.max(0, inv.onHandQty - item.quantity);
        const nextReserved = Math.max(0, inv.reservedQty - item.quantity);
        await tx.inventoryItem.update({
          where: { id: inv.id },
          data: {
            onHandQty: nextOnHand,
            reservedQty: nextReserved,
            availabilityStatus: computeAvailability(nextOnHand, nextReserved, inv.lowStockThreshold),
          },
        });
      }

      const updated = await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: { status: 'COMMITTED', committedAt: new Date() },
        include: { items: true },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: 'inventory.updated',
          eventVersion: '1.0',
          correlationId,
          payload: { orderId, storeId: reservation.storeId, committed: true },
        },
      });
      return { reservation: updated, alreadyCommitted: false };
    });
  }

  async releaseReservation(orderId: string, reason: string, correlationId: string) {
    return this.prisma.$transaction(async (tx) => {
      const reservation = await tx.inventoryReservation.findUnique({
        where: { orderId },
        include: { items: true },
      });
      if (!reservation) return { released: false, reason: 'NOT_FOUND' };
      if (reservation.status === 'RELEASED' || reservation.status === 'EXPIRED') {
        return { released: true, idempotentReplay: true, reservation };
      }
      if (reservation.status === 'COMMITTED') {
        // Post-commit cancellation restocks onHandQty explicitly
        for (const item of reservation.items) {
          const inv = await tx.inventoryItem.findUnique({ where: { listingId: item.listingId } });
          if (!inv) continue;
          const nextOnHand = inv.onHandQty + item.quantity;
          await tx.inventoryItem.update({
            where: { id: inv.id },
            data: {
              onHandQty: nextOnHand,
              availabilityStatus: computeAvailability(nextOnHand, inv.reservedQty, inv.lowStockThreshold),
            },
          });
        }
      } else {
        for (const item of reservation.items) {
          const inv = await tx.inventoryItem.findUnique({ where: { listingId: item.listingId } });
          if (!inv) continue;
          const nextReserved = Math.max(0, inv.reservedQty - item.quantity);
          await tx.inventoryItem.update({
            where: { id: inv.id },
            data: {
              reservedQty: nextReserved,
              availabilityStatus: computeAvailability(inv.onHandQty, nextReserved, inv.lowStockThreshold),
            },
          });
        }
      }

      const nextStatus = reason === 'EXPIRED' ? 'EXPIRED' : 'RELEASED';
      const updated = await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: { status: nextStatus, releasedAt: new Date(), reason },
        include: { items: true },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: 'inventory.released',
          eventVersion: '1.0',
          correlationId,
          payload: { orderId, reservationId: reservation.id, reason },
        },
      });
      return { released: true, idempotentReplay: false, reservation: updated };
    });
  }

  async sweepExpiredReservations(now = new Date()): Promise<number> {
    const expired = await this.prisma.inventoryReservation.findMany({
      where: { status: 'ACTIVE', expiresAt: { lt: now } },
      take: 25,
    });
    let count = 0;
    for (const r of expired) {
      const res = await this.releaseReservation(r.orderId, 'EXPIRED', crypto.randomUUID());
      if (res.released && !res.idempotentReplay) count += 1;
    }
    return count;
  }

  async listAdjustments(ownerUserId: string, storeId: string) {
    const sample = await this.prisma.inventoryItem.findFirst({ where: { storeId, ownerUserId } });
    if (!sample) {
      const anyForStore = await this.prisma.inventoryItem.findFirst({ where: { storeId } });
      if (anyForStore && anyForStore.ownerUserId !== ownerUserId) {
        throw new ForbiddenError('Cannot view another store adjustment log');
      }
    }
    return this.prisma.inventoryAdjustment.findMany({
      where: { storeId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
}
