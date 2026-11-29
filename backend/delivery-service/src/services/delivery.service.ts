import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { AssignmentStatus, PartnerApprovalStatus, PrismaClient } from '@prisma/client';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  type DomainEventEnvelope,
  type ServiceMetrics,
} from '../lib/infra.js';

export interface PartnerCandidate {
  id: string;
  userId: string;
  fullName: string;
  currentLat: number;
  currentLng: number;
  activeAssignmentCount: number;
  ratingAvg: number;
  distanceKm: number;
}

export interface AssignmentRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  pickupLat: number;
  pickupLng: number;
  customerId: string;
  deliveryLabel: string;
  deliveryArea: string;
  deliveryAddressLine: string;
  deliveryLat: number;
  deliveryLng: number;
  partnerId: string | null;
  partnerUserId: string | null;
  status: AssignmentStatus;
  compensationPaise: number;
  offerExpiresAt: Date | null;
  acceptedAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export function projectPartnerAssignment(a: AssignmentRecord, viewerUserId: string) {
  const isActiveAccepted =
    a.partnerUserId === viewerUserId &&
    (a.status === 'ACCEPTED' || a.status === 'PICKED_UP' || a.status === 'OUT_FOR_DELIVERY');
  const isCompletedOrClosed = a.status === 'DELIVERED' || a.status === 'CANCELLED' || a.status === 'EXPIRED';

  return {
    id: a.id,
    orderId: a.orderId,
    orderNumber: a.orderNumber,
    storeId: a.storeId,
    storeName: a.storeName,
    pickupLat: a.pickupLat,
    pickupLng: a.pickupLng,
    deliveryLabel: a.deliveryLabel,
    deliveryArea: a.deliveryArea,
    addressStatus: isActiveAccepted
      ? 'REVEALED'
      : isCompletedOrClosed
        ? 'ARCHIVED'
        : 'PROTECTED_UNTIL_ACCEPTED',
    deliveryAddressLine: isActiveAccepted
      ? a.deliveryAddressLine
      : isCompletedOrClosed
        ? null
        : '[Protected until offer is accepted]',
    deliveryLat: isActiveAccepted ? a.deliveryLat : null,
    deliveryLng: isActiveAccepted ? a.deliveryLng : null,
    status: a.status,
    compensationPaise: a.compensationPaise,
    offerExpiresAt: a.offerExpiresAt,
    acceptedAt: a.acceptedAt,
    pickedUpAt: a.pickedUpAt,
    deliveredAt: a.deliveredAt,
    createdAt: a.createdAt,
  };
}

export class DeliveryService {
  private readonly streamEmitter = new EventEmitter();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly metrics: ServiceMetrics,
    private readonly offerTimeoutSec: number,
  ) {
    this.streamEmitter.setMaxListeners(200);
  }

  subscribePartner(userId: string, listener: (payload: Record<string, unknown>) => void): () => void {
    const channel = `partner:${userId}`;
    this.streamEmitter.on(channel, listener);
    return () => {
      this.streamEmitter.off(channel, listener);
    };
  }

  private notifyPartner(userId: string | null | undefined, event: string, extra: Record<string, unknown> = {}) {
    if (!userId) return;
    this.streamEmitter.emit(`partner:${userId}`, {
      type: event,
      timestamp: new Date().toISOString(),
      ...extra,
    });
  }

  private async findNearestEligiblePartner(
    pickupLat: number,
    pickupLng: number,
    excludePartnerIds: string[],
    radiusMeters: number,
  ): Promise<PartnerCandidate | null> {
    const excluded = excludePartnerIds.length > 0 ? excludePartnerIds : ['00000000-0000-0000-0000-000000000000'];
    const rows = await this.prisma.$queryRaw<PartnerCandidate[]>`
      SELECT
        id,
        user_id AS "userId",
        full_name AS "fullName",
        current_lat AS "currentLat",
        current_lng AS "currentLng",
        active_assignment_count AS "activeAssignmentCount",
        rating_avg AS "ratingAvg",
        ST_Distance(
          current_location,
          ST_SetSRID(ST_MakePoint(${pickupLng}, ${pickupLat}), 4326)::geography
        ) / 1000.0 AS "distanceKm"
      FROM delivery_partners
      WHERE approval_status = 'APPROVED'
        AND availability_status = 'ONLINE_AVAILABLE'
        AND active_assignment_count < 2
        AND id <> ALL(${excluded}::uuid[])
        AND ST_DWithin(
          current_location,
          ST_SetSRID(ST_MakePoint(${pickupLng}, ${pickupLat}), 4326)::geography,
          ${radiusMeters}
        )
      ORDER BY active_assignment_count ASC, "distanceKm" ASC, rating_avg DESC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `;
    return rows[0] ?? null;
  }

  private async pickCandidateWithFallback(pickupLat: number, pickupLng: number, excludePartnerIds: string[]) {
    const within2Km = await this.findNearestEligiblePartner(pickupLat, pickupLng, excludePartnerIds, 2000);
    if (within2Km) return within2Km;
    return this.findNearestEligiblePartner(pickupLat, pickupLng, excludePartnerIds, 5000);
  }

  async getOrCreatePartnerProfile(userId: string) {
    const partner = await this.prisma.deliveryPartner.findUnique({ where: { userId } });
    if (!partner) throw new NotFoundError('Delivery partner profile not found');
    return partner;
  }

  async registerPartnerProfile(
    userId: string,
    input: {
      fullName: string;
      phone: string;
      vehicleType: string;
      vehicleNumber: string;
      currentArea: string;
      currentLat: number;
      currentLng: number;
    },
  ) {
    const existing = await this.prisma.deliveryPartner.findUnique({ where: { userId } });
    if (existing) return existing;

    const created = await this.prisma.deliveryPartner.create({
      data: {
        id: crypto.randomUUID(),
        userId,
        fullName: input.fullName,
        phone: input.phone,
        vehicleType: input.vehicleType,
        vehicleNumber: input.vehicleNumber,
        approvalStatus: 'PENDING_APPROVAL',
        availabilityStatus: 'OFFLINE',
        currentArea: input.currentArea,
        currentLat: input.currentLat,
        currentLng: input.currentLng,
      },
    });
    await this.prisma.$executeRaw`
      UPDATE delivery_partners
      SET current_location = ST_SetSRID(ST_MakePoint(${input.currentLng}, ${input.currentLat}), 4326)::geography
      WHERE id = ${created.id}::uuid
    `.catch(() => {});
    return created;
  }

  async adminListPartners(approvalStatus?: PartnerApprovalStatus) {
    return this.prisma.deliveryPartner.findMany({
      where: approvalStatus ? { approvalStatus } : {},
      orderBy: [{ approvalStatus: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async adminReviewPartner(adminId: string, partnerId: string, approvalStatus: 'APPROVED' | 'REJECTED' | 'SUSPENDED', correlationId: string) {
    const partner = await this.prisma.deliveryPartner.findUnique({ where: { id: partnerId } });
    if (!partner) throw new NotFoundError('Delivery partner not found');

    const updated = await this.prisma.$transaction(async (tx) => {
      const p = await tx.deliveryPartner.update({
        where: { id: partnerId },
        data: {
          approvalStatus,
          ...(approvalStatus !== 'APPROVED' ? { availabilityStatus: 'OFFLINE' } : {}),
        },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: approvalStatus === 'APPROVED' ? 'partner.approved' : 'partner.status_changed',
          eventVersion: '1.0',
          correlationId,
          payload: { partnerId, userId: partner.userId, adminId, approvalStatus },
        },
      });
      return p;
    });
    return updated;
  }

  async setAvailability(
    userId: string,
    status: 'OFFLINE' | 'ONLINE_AVAILABLE',
    location?: { lat: number; lng: number; area?: string },
  ) {
    const partner = await this.prisma.deliveryPartner.findUnique({ where: { userId } });
    if (!partner) throw new NotFoundError('Partner profile not found');
    if (partner.approvalStatus !== 'APPROVED') {
      throw new ForbiddenError(`Partner must be APPROVED to change availability (current: ${partner.approvalStatus})`);
    }
    if (status === 'OFFLINE' && partner.activeAssignmentCount > 0) {
      throw new ConflictError('Complete active delivery assignment before going offline', 'ACTIVE_ASSIGNMENT_EXISTS');
    }

    const updated = await this.prisma.deliveryPartner.update({
      where: { id: partner.id },
      data: {
        availabilityStatus: partner.activeAssignmentCount > 0 ? 'ON_DELIVERY' : status,
        ...(location
          ? {
              currentLat: location.lat,
              currentLng: location.lng,
              ...(location.area ? { currentArea: location.area } : {}),
            }
          : {}),
        lastHeartbeatAt: new Date(),
      },
    });
    if (location) {
      await this.prisma.$executeRaw`
        UPDATE delivery_partners
        SET current_location = ST_SetSRID(ST_MakePoint(${location.lng}, ${location.lat}), 4326)::geography
        WHERE id = ${partner.id}::uuid
      `.catch(() => {});
    }
    this.notifyPartner(userId, 'availability.updated', { availabilityStatus: updated.availabilityStatus });
    return updated;
  }

  async recordHeartbeat(userId: string, lat: number, lng: number, assignmentId?: string) {
    const partner = await this.prisma.deliveryPartner.findUnique({ where: { userId } });
    if (!partner) throw new NotFoundError('Partner profile not found');
    await this.prisma.deliveryPartner.update({
      where: { id: partner.id },
      data: { currentLat: lat, currentLng: lng, lastHeartbeatAt: new Date() },
    });
    await this.prisma.$executeRaw`
      UPDATE delivery_partners
      SET current_location = ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
      WHERE id = ${partner.id}::uuid
    `.catch(() => {});

    if (assignmentId) {
      const assignment = await this.prisma.deliveryAssignment.findUnique({ where: { id: assignmentId } });
      if (!assignment || assignment.partnerId !== partner.id) {
        throw new ForbiddenError('Cannot log tracking ping for unassigned order');
      }
      await this.prisma.deliveryTrackingPing.create({
        data: { id: crypto.randomUUID(), assignmentId, partnerId: partner.id, lat, lng },
      });
    }
    return { recorded: true, lat, lng };
  }

  async dispatchOrder(
    input: {
      orderId: string;
      orderNumber: string;
      storeId: string;
      storeName: string;
      pickupLat: number;
      pickupLng: number;
      customerId: string;
      deliveryLabel: string;
      deliveryArea: string;
      deliveryAddressLine: string;
      deliveryLat: number;
      deliveryLng: number;
      compensationPaise?: number;
    },
    correlationId: string,
  ) {
    const existing = await this.prisma.deliveryAssignment.findUnique({ where: { orderId: input.orderId } });
    if (existing && existing.status !== 'EXPIRED') return existing;

    const priorAttempts = await this.prisma.deliveryOfferAttempt.findMany({ where: { orderId: input.orderId } });
    const excludedIds = priorAttempts.map((a) => a.partnerId);

    return this.prisma.$transaction(async (tx) => {
      const candidate = await this.pickCandidateWithFallback(input.pickupLat, input.pickupLng, excludedIds);
      const expiresAt = new Date(Date.now() + this.offerTimeoutSec * 1000);
      const assignmentId = existing?.id ?? crypto.randomUUID();

      const assignment = existing
        ? await tx.deliveryAssignment.update({
            where: { id: existing.id },
            data: {
              partnerId: candidate?.id ?? null,
              partnerUserId: candidate?.userId ?? null,
              status: candidate ? 'OFFERED' : 'EXPIRED',
              offerExpiresAt: candidate ? expiresAt : null,
            },
          })
        : await tx.deliveryAssignment.create({
            data: {
              id: assignmentId,
              orderId: input.orderId,
              orderNumber: input.orderNumber,
              storeId: input.storeId,
              storeName: input.storeName,
              pickupLat: input.pickupLat,
              pickupLng: input.pickupLng,
              customerId: input.customerId,
              deliveryLabel: input.deliveryLabel,
              deliveryArea: input.deliveryArea,
              deliveryAddressLine: input.deliveryAddressLine,
              deliveryLat: input.deliveryLat,
              deliveryLng: input.deliveryLng,
              partnerId: candidate?.id ?? null,
              partnerUserId: candidate?.userId ?? null,
              status: candidate ? 'OFFERED' : 'EXPIRED',
              compensationPaise: input.compensationPaise ?? 3000,
              offerExpiresAt: candidate ? expiresAt : null,
            },
          });

      if (candidate) {
        await tx.deliveryOfferAttempt.create({
          data: { id: crypto.randomUUID(), orderId: input.orderId, partnerId: candidate.id, status: 'OFFERED' },
        });
        await tx.outboxEvent.create({
          data: {
            id: crypto.randomUUID(),
            eventId: crypto.randomUUID(),
            eventType: 'delivery.assigned',
            eventVersion: '1.0',
            correlationId,
            payload: { orderId: input.orderId, assignmentId: assignment.id, partnerId: candidate.id, partnerUserId: candidate.userId },
          },
        });
        this.metrics.deliveryAssignmentsTotal.inc({ status: 'OFFERED' });
      }
      if (candidate) {
        this.notifyPartner(candidate.userId, 'assignment.offered', { assignmentId: assignment.id, orderId: input.orderId });
      }
      return assignment;
    });
  }

  async acceptOffer(userId: string, assignmentId: string, correlationId: string) {
    const partner = await this.getOrCreatePartnerProfile(userId);
    if (partner.approvalStatus !== 'APPROVED') throw new ForbiddenError('Partner account is not approved');

    const assignment = await this.prisma.deliveryAssignment.findUnique({ where: { id: assignmentId } });
    if (!assignment) throw new NotFoundError('Delivery assignment not found');
    if (assignment.partnerId !== partner.id) throw new ForbiddenError('Offer does not belong to you');
    if (assignment.status !== 'OFFERED') throw new ConflictError(`Cannot accept assignment in status ${assignment.status}`, 'INVALID_ASSIGNMENT_STATE');
    if (assignment.offerExpiresAt && assignment.offerExpiresAt.getTime() < Date.now()) {
      throw new ConflictError('Delivery offer has expired', 'OFFER_EXPIRED');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const a = await tx.deliveryAssignment.update({
        where: { id: assignmentId },
        data: { status: 'ACCEPTED', acceptedAt: new Date() },
      });
      await tx.deliveryOfferAttempt.update({
        where: { orderId_partnerId: { orderId: assignment.orderId, partnerId: partner.id } },
        data: { status: 'ACCEPTED' },
      });
      await tx.deliveryPartner.update({
        where: { id: partner.id },
        data: { availabilityStatus: 'ON_DELIVERY', activeAssignmentCount: { increment: 1 } },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: 'delivery.accepted',
          eventVersion: '1.0',
          correlationId,
          payload: { orderId: assignment.orderId, assignmentId: a.id, partnerId: partner.id, partnerUserId: userId },
        },
      });
      return a;
    });

    this.metrics.deliveryAssignmentsTotal.inc({ status: 'ACCEPTED' });
    this.notifyPartner(userId, 'assignment.accepted', { assignmentId: updated.id, orderId: updated.orderId });
    return projectPartnerAssignment(updated as AssignmentRecord, userId);
  }

  async declineOffer(userId: string, assignmentId: string, correlationId: string) {
    const partner = await this.getOrCreatePartnerProfile(userId);
    const assignment = await this.prisma.deliveryAssignment.findUnique({ where: { id: assignmentId } });
    if (!assignment) throw new NotFoundError('Delivery assignment not found');
    if (assignment.partnerId !== partner.id) throw new ForbiddenError('Offer does not belong to you');
    if (assignment.status !== 'OFFERED') throw new ConflictError('Only offered assignments can be declined');

    await this.prisma.$transaction(async (tx) => {
      await tx.deliveryOfferAttempt.update({
        where: { orderId_partnerId: { orderId: assignment.orderId, partnerId: partner.id } },
        data: { status: 'DECLINED' },
      });
      await tx.deliveryAssignment.update({
        where: { id: assignmentId },
        data: { status: 'EXPIRED', partnerId: null, partnerUserId: null, offerExpiresAt: null },
      });
    });

    const redispatched = await this.dispatchOrder(
      {
        orderId: assignment.orderId,
        orderNumber: assignment.orderNumber,
        storeId: assignment.storeId,
        storeName: assignment.storeName,
        pickupLat: assignment.pickupLat,
        pickupLng: assignment.pickupLng,
        customerId: assignment.customerId,
        deliveryLabel: assignment.deliveryLabel,
        deliveryArea: assignment.deliveryArea,
        deliveryAddressLine: assignment.deliveryAddressLine,
        deliveryLat: assignment.deliveryLat,
        deliveryLng: assignment.deliveryLng,
        compensationPaise: assignment.compensationPaise,
      },
      correlationId,
    );
    this.notifyPartner(userId, 'assignment.declined', { assignmentId });
    return { declined: true, reassigned: redispatched.status === 'OFFERED', nextPartnerId: redispatched.partnerId };
  }

  async advanceStatus(userId: string, assignmentId: string, nextStatus: 'PICKED_UP' | 'OUT_FOR_DELIVERY' | 'DELIVERED', correlationId: string) {
    const partner = await this.getOrCreatePartnerProfile(userId);
    const assignment = await this.prisma.deliveryAssignment.findUnique({ where: { id: assignmentId } });
    if (!assignment) throw new NotFoundError('Delivery assignment not found');
    if (assignment.partnerId !== partner.id) throw new ForbiddenError('Cannot update another partner assignment');

    const expectedPrev: Record<typeof nextStatus, AssignmentStatus> = {
      PICKED_UP: 'ACCEPTED',
      OUT_FOR_DELIVERY: 'PICKED_UP',
      DELIVERED: 'OUT_FOR_DELIVERY',
    };
    if (assignment.status !== expectedPrev[nextStatus]) {
      throw new ConflictError(`Invalid delivery progression from ${assignment.status} to ${nextStatus}`, 'INVALID_DELIVERY_TRANSITION');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const a = await tx.deliveryAssignment.update({
        where: { id: assignmentId },
        data: {
          status: nextStatus,
          ...(nextStatus === 'PICKED_UP' ? { pickedUpAt: new Date() } : {}),
          ...(nextStatus === 'DELIVERED' ? { deliveredAt: new Date() } : {}),
        },
      });
      if (nextStatus === 'DELIVERED') {
        const nextCount = Math.max(0, partner.activeAssignmentCount - 1);
        await tx.deliveryPartner.update({
          where: { id: partner.id },
          data: {
            activeAssignmentCount: nextCount,
            completedDeliveries: { increment: 1 },
            availabilityStatus: nextCount === 0 ? 'ONLINE_AVAILABLE' : 'ON_DELIVERY',
          },
        });
      }

      const eventType =
        nextStatus === 'PICKED_UP'
          ? 'delivery.picked_up'
          : nextStatus === 'OUT_FOR_DELIVERY'
            ? 'delivery.status_updated'
            : 'delivery.completed';

      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType,
          eventVersion: '1.0',
          correlationId,
          payload: {
            orderId: assignment.orderId,
            assignmentId: a.id,
            storeId: assignment.storeId,
            partnerId: partner.id,
            partnerUserId: userId,
            status: nextStatus,
            deliveryChargePaise: assignment.compensationPaise,
          },
        },
      });
      return a;
    });

    this.metrics.deliveryAssignmentsTotal.inc({ status: nextStatus });
    this.notifyPartner(userId, 'assignment.status_updated', {
      assignmentId: updated.id,
      orderId: updated.orderId,
      status: nextStatus,
    });
    return projectPartnerAssignment(updated as AssignmentRecord, userId);
  }

  async sweepExpiredOffers(now = new Date()): Promise<number> {
    const expired = await this.prisma.deliveryAssignment.findMany({
      where: { status: 'OFFERED', offerExpiresAt: { lt: now } },
      take: 25,
    });
    let swept = 0;
    for (const a of expired) {
      if (a.partnerId) {
        await this.prisma.deliveryOfferAttempt.update({
          where: { orderId_partnerId: { orderId: a.orderId, partnerId: a.partnerId } },
          data: { status: 'EXPIRED' },
        }).catch(() => {});
      }
      await this.prisma.deliveryAssignment.update({
        where: { id: a.id },
        data: { status: 'EXPIRED', partnerId: null, partnerUserId: null, offerExpiresAt: null },
      });
      await this.dispatchOrder(
        {
          orderId: a.orderId,
          orderNumber: a.orderNumber,
          storeId: a.storeId,
          storeName: a.storeName,
          pickupLat: a.pickupLat,
          pickupLng: a.pickupLng,
          customerId: a.customerId,
          deliveryLabel: a.deliveryLabel,
          deliveryArea: a.deliveryArea,
          deliveryAddressLine: a.deliveryAddressLine,
          deliveryLat: a.deliveryLat,
          deliveryLng: a.deliveryLng,
          compensationPaise: a.compensationPaise,
        },
        crypto.randomUUID(),
      );
      swept += 1;
    }
    return swept;
  }

  async listPartnerAssignments(userId: string) {
    const partner = await this.getOrCreatePartnerProfile(userId);
    const rows = await this.prisma.deliveryAssignment.findMany({
      where: { partnerId: partner.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => projectPartnerAssignment(r as AssignmentRecord, userId));
  }

  async getCustomerOrderTracking(customerId: string, orderId: string) {
    const a = await this.prisma.deliveryAssignment.findUnique({ where: { orderId }, include: { partner: true } });
    if (!a) throw new NotFoundError('Delivery tracking not started for this order');
    if (a.customerId !== customerId) throw new ForbiddenError('Cannot view tracking for another customer order');
    const latestPing = await this.prisma.deliveryTrackingPing.findFirst({
      where: { assignmentId: a.id },
      orderBy: { createdAt: 'desc' },
    });
    return {
      orderId: a.orderId,
      status: a.status,
      partner: a.partner
        ? { id: a.partner.id, fullName: a.partner.fullName, vehicleType: a.partner.vehicleType, ratingAvg: a.partner.ratingAvg }
        : null,
      liveLocation: latestPing ? { lat: latestPing.lat, lng: latestPing.lng, recordedAt: latestPing.createdAt } : null,
      acceptedAt: a.acceptedAt,
      pickedUpAt: a.pickedUpAt,
      deliveredAt: a.deliveredAt,
    };
  }

  async handleDomainEvent(envelope: DomainEventEnvelope) {
    const seen = await this.prisma.processedEvent.findUnique({ where: { eventId: envelope.eventId } });
    if (seen) return;

    if (envelope.eventType === 'order.ready_for_pickup') {
      const p = envelope.payload;
      await this.dispatchOrder(
        {
          orderId: String(p.orderId),
          orderNumber: String(p.orderNumber ?? p.orderId),
          storeId: String(p.storeId),
          storeName: String(p.storeName ?? 'Partner Store'),
          pickupLat: Number(p.pickupLat ?? 17.4368),
          pickupLng: Number(p.pickupLng ?? 78.4479),
          customerId: String(p.customerId),
          deliveryLabel: String(p.deliveryLabel ?? 'Home'),
          deliveryArea: String(p.deliveryArea ?? 'Hyderabad'),
          deliveryAddressLine: String(p.deliveryAddressLine ?? ''),
          deliveryLat: Number(p.deliveryLat ?? 17.4375),
          deliveryLng: Number(p.deliveryLng ?? 78.4483),
        },
        envelope.correlationId,
      );
    } else if (envelope.eventType === 'order.cancelled') {
      const orderId = String(envelope.payload.orderId ?? '');
      const a = orderId ? await this.prisma.deliveryAssignment.findUnique({ where: { orderId } }) : null;
      if (a && (a.status === 'OFFERED' || a.status === 'ACCEPTED')) {
        await this.prisma.deliveryAssignment.update({
          where: { id: a.id },
          data: { status: 'CANCELLED', cancellationReason: String(envelope.payload.reason ?? 'Order cancelled') },
        });
        if (a.partnerId && a.status === 'ACCEPTED') {
          await this.prisma.deliveryPartner.update({
            where: { id: a.partnerId },
            data: { activeAssignmentCount: { decrement: 1 }, availabilityStatus: 'ONLINE_AVAILABLE' },
          }).catch(() => {});
        }
        this.notifyPartner(a.partnerUserId, 'assignment.cancelled', { assignmentId: a.id, orderId });
      }
    }

    await this.prisma.processedEvent.create({
      data: { eventId: envelope.eventId, eventType: envelope.eventType, consumerService: 'delivery-service' },
    });
  }
}
