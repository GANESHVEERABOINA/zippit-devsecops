import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { ForbiddenError, NotFoundError } from '../lib/errors.js';
import type { DomainEventEnvelope } from '../lib/rabbitmq.js';
import type { ServiceMetrics } from '../lib/metrics.js';

export interface CreateAddressInput {
  label: string;
  recipient: string;
  phone: string;
  line1: string;
  landmark?: string;
  area: string;
  city?: string;
  pincode: string;
  latitude: number;
  longitude: number;
  isDefault?: boolean;
}

export class UserService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly metrics: ServiceMetrics,
  ) {}

  async handleDomainEvent(envelope: DomainEventEnvelope): Promise<void> {
    if (envelope.eventType !== 'user.created') return;
    const p = envelope.payload;
    const userId = String(p.userId ?? '');
    const email = String(p.email ?? '');
    const fullName = String(p.fullName ?? '');
    const role = String(p.role ?? 'CUSTOMER');
    if (!userId || !email) return;

    await this.prisma.$transaction(async (tx) => {
      const seen = await tx.processedEvent.findUnique({ where: { eventId: envelope.eventId } });
      if (seen) {
        this.metrics.eventsProcessedTotal.inc({ event_type: envelope.eventType, outcome: 'duplicate_ignored' });
        return;
      }
      await tx.userProfile.upsert({
        where: { userId },
        update: { email, fullName, role },
        create: { userId, email, fullName, role },
      });
      await tx.processedEvent.create({
        data: {
          eventId: envelope.eventId,
          eventType: envelope.eventType,
          consumerService: 'user-service',
        },
      });
      this.metrics.eventsProcessedTotal.inc({ event_type: envelope.eventType, outcome: 'processed' });
    });
  }

  async getOrInitProfile(userId: string, email: string, role: string) {
    let profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      include: { addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] } },
    });
    if (!profile) {
      profile = await this.prisma.userProfile.create({
        data: {
          userId,
          email,
          fullName: email.split('@')[0] || 'Zippit User',
          role,
        },
        include: { addresses: true },
      });
    }
    return profile;
  }

  async updateProfile(
    userId: string,
    email: string,
    role: string,
    data: { fullName?: string; phone?: string; preferredPaymentMode?: string; notifyOrderUpdates?: boolean; notifyPromotions?: boolean },
  ) {
    await this.getOrInitProfile(userId, email, role);
    return this.prisma.userProfile.update({
      where: { userId },
      data,
    });
  }

  async listAddresses(userId: string) {
    return this.prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async createAddress(userId: string, email: string, role: string, input: CreateAddressInput) {
    await this.getOrInitProfile(userId, email, role);
    const id = crypto.randomUUID();
    return this.prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
      }
      return tx.address.create({
        data: {
          id,
          userId,
          label: input.label,
          recipient: input.recipient,
          phone: input.phone,
          line1: input.line1,
          landmark: input.landmark ?? null,
          area: input.area,
          city: input.city ?? 'Hyderabad',
          pincode: input.pincode,
          latitude: input.latitude,
          longitude: input.longitude,
          isDefault: Boolean(input.isDefault),
        },
      });
    });
  }

  async updateAddress(userId: string, addressId: string, data: Partial<CreateAddressInput>) {
    const existing = await this.prisma.address.findUnique({ where: { id: addressId } });
    if (!existing) throw new NotFoundError('Address not found');
    if (existing.userId !== userId) throw new ForbiddenError('Cannot modify another customer address');
    return this.prisma.$transaction(async (tx) => {
      if (data.isDefault) {
        await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
      }
      return tx.address.update({ where: { id: addressId }, data });
    });
  }

  async deleteAddress(userId: string, addressId: string) {
    const existing = await this.prisma.address.findUnique({ where: { id: addressId } });
    if (!existing) throw new NotFoundError('Address not found');
    if (existing.userId !== userId) throw new ForbiddenError('Cannot delete another customer address');
    await this.prisma.address.delete({ where: { id: addressId } });
  }

  async getAddressForInternalService(userId: string, addressId: string) {
    const addr = await this.prisma.address.findUnique({ where: { id: addressId } });
    if (!addr || addr.userId !== userId) {
      throw new NotFoundError('Customer address not found');
    }
    return addr;
  }

  async adminListProfiles(page = 1, limit = 50) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const skip = (Math.max(page, 1) - 1) * safeLimit;
    const [items, total] = await Promise.all([
      this.prisma.userProfile.findMany({
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: { _count: { select: { addresses: true } } },
      }),
      this.prisma.userProfile.count(),
    ]);
    return { items, total, page, limit: safeLimit };
  }
}
